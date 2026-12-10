/**
 * Duct auto layout: from a ducted unit and the diffusers / grilles it serves,
 * the whole duct system as ordinary runs — routed, sized for the airflow and
 * connected the way it is installed:
 *
 *  - Plenum + runouts: a short duct off the collar into a plenum box, one round
 *    spigot (spin-in + damper) per terminal, then rigid round and a flexible
 *    runout (SMACNA Fig. 2-15). Offered for a compact group.
 *  - Trunk + branches: a rectangular trunk off the collar (straight, turned
 *    once, or split both ways), reduced along its length as take-offs leave
 *    it, a spin-in + damper take-off per terminal, rigid round, then flex.
 *
 * Every candidate is built as real runs, planned by the fabrication planner
 * and clash-checked; the cheapest without errors wins. The layout is worked in
 * the collar's own frame (x along its normal, y across), so the orthogonal
 * router's cardinal directions follow the unit whatever its rotation.
 *
 * Sizing is the equal-friction method with velocity caps (ductSizing.ts);
 * the design values are project settings labelled practice.
 */
import type { HvacElement, Point2D } from '../../../../types';
import { cutWork, tickWork, widenWorkRange, workRange } from '../autoRouteWork';
import { getActiveRoutingBuilding } from '../buildingRoutingState';
import { isCondensatePipe } from '../condensate/condensateTypes';
import { listNetworkPipeLanes } from '../networkPipeClearance';
import { findObstacleAwareOrthogonalRoute } from '../obstacleAwareOrthogonalRoute';
import { isRefrigerantPipeElementType } from '../refrigerantPipePairModel';

import { airHandlerDuctConnection } from './airHandlerDuctConnection';
import { isPackagedUnit } from './airSystemUnits';
import { voidNeed } from './ceilingClearance';
import { listAirPorts, type DuctAirPort } from './ductAirPorts';
import { roomIdOf } from './ductAirSystems';
import { withAngledOffsets, type OffsetTap } from './ductAngledOffsets';
import {
  ALL_FLEX_REACH_MM,
  RUNOUT_TARGETS_MM,
  addRunObstacles,
  boxToLocal,
  branchStubMm,
  cardinal,
  contextInsulationMm,
  dirToLocal,
  dot,
  flexFit,
  flexOk,
  footprintCorners,
  mergeRouteObstacles,
  newBuild,
  obstaclesFor,
  polylineHits,
  roundUp,
  segmentBlocked,
  segmentHitsBox,
  simplifyCollinear,
  spigotVariants,
  stretchBlocked,
  sub,
  toLocal,
  toWorld,
  type AutoDuctIssue,
  type Build,
  type Frame,
  type ServiceCtx,
  type TerminalCtx,
} from './ductAutoContext';
import { windingIssues } from './ductAutoWinding';
import { spigotOrigin, splitOrigin, tapOrigin } from './ductBranchTargets';
import { legNormal } from './ductBranches';
import { ductWallsFromInputs, withActiveDuctBuilding, type DuctRoomOutline, type DuctWall, type DuctWallInput } from './ductBuilding';
import { clearanceSkinMm, soffitGapMm } from './ductClearance';
import { DUCT_CROSSING_GAP_MM, planDuctCrossing, type CrossedDuct } from './ductCrossing';
import { buildDuctRunDraft, buildDuctRunDraftElement, type DuctDraftOrigin, type DuctDraftPoint } from './ductDraft';
import { EMPTY_COST, energyPricePerPa, formatCost, priceDuctPlans, type DuctCostBreakdown } from './ductEconomics';
import { planDuctRunSpec, transitionMinLengthMm, type DuctFabricationPlan } from './ductFabricationPlanner';
import { ductRunElementWithSpec } from './ductFollow';
import { ductInsulationThicknessMm } from './ductInsulation';
import { ductBranchesOf } from './ductNetwork';
import { wallCrossingRule } from './ductPenetrations';
import { checkSpigotFit } from './ductPlenum';
import { systemPressure, type ServicePressure } from './ductPressure';
import { SMACNA_TABLE_3_1 } from './ductRoundRules';
import { sectionsOffRule } from './ductRuleBreaks';
import { ductVoidGaps, type DuctDesignSettings } from './ductSettings';
import { ductRectStepMm, ductRoundSizesMm, onStep } from './ductSizeCatalog';
import {
  equivalentDiameterMm,
  neckForAirflow,
  neckVelocityMs,
  readUnitAirData,
  shareAirflow,
  sizeRectangular,
  sizeRound,
  sizingLimits,
  velocityMs,
  velocityPressurePa,
  type FanSpeed,
} from './ductSizing';
import { getDuctSupportPlan, resolveSoffitZ } from './ductSupports';
import { linkSizingBasis, sizeDuctSystem, type DuctSystemSizingReport } from './ductSystemSizing';
import { filterPanelsServed, growableNecksMm, isDuctTerminalElement, listTerminalPorts, readDuctTerminalSpec, terminalPressureDropPa, type DuctTerminalSpigotEntry } from './ductTerminals';
import {
  isDuctElement,
  isRoundLeg,
  readDuctRunSpec,
  roundLeg,
  splitEnd,
  type DuctLeg,
  type DuctRunSpec,
  type DuctService,
  type DuctSide,
  type DuctSpigotFace,
  type DuctSplitStyle,
  type DuctTapStart,
  type DuctTapStyle,
  type DuctSystemSizing,
} from './ductTypes';
import { unitTurnToFaceTerminals } from './ductUnitAdvice';
import { boxesOverlap, clashMessage, ductBoxesOf, ductRouteVolumes, findDuctClashes, terminalBoxOf } from './ductVolumes';
import { asTolerated, faultCount, tidiedOption, type TidyTools } from './optimizer/designTidy';
import { allRuns, designFromRuns, withReplaced, type ServiceDesign } from './optimizer/designTree';
import { DOUBLE_BACK_TERMINAL, optimiseService, uncheckedSizes, verifyRuns, type ServiceOption, type TreeFailure } from './optimizer/ductOptimizer';
import { explainBlockedCollar, explainNoCleanDesign, explainNoLayout } from './optimizer/failureMessages';
import { buildCulprits, layoutCulprits, standInRule, withForcedDoublingBack, withStubsAtCollars, withToleratedDoublingBack, type StandIn } from './optimizer/layoutChoice';
import { searchLayouts, type LayoutSearchWork, type SearchedLayout } from './optimizer/layoutSearch';
import { BULLHEAD_WHERE_NO_Y } from './optimizer/realiseDesign';
import { newRouteCallShare, reuseRouteCall, routeCallKey, storeRouteCall, type RouteCallShare } from './optimizer/routeCallShare';
import { cutsFromErrors, cutsFromFailures } from './optimizer/routerCuts';
import { buildRoutingGraph, ROUTE_CLEARANCE_MM } from './optimizer/routingGraph';
import { legLabel, MAX_RECT_HEIGHT_MM, SizingModel, type ShapeMode } from './optimizer/sizingModel';
import { emptyCuts, GROUPED_MAX_TERMINALS, groupTerminals, layerMemoWorthKeeping, newLayerMemo, routeTrees, type LayerMemo } from './optimizer/steinerArborescence';
import { designedDoublingBack, isZonedDesign, learnZonedDesigns, zonedDesigns } from './optimizer/zonedDesign';
import { packagedConnectionVolumes, packagedDuctConnection, type PackagedConnectionResult } from './packagedDuctConnection';

export type { AutoDuctIssue, AutoDuctIssueCode } from './ductAutoContext';

export type AutoDuctLayoutChoice = 'auto' | 'plenum' | 'trunk';
export type AutoDuctLayoutKind = 'plenum' | 'trunk-straight' | 'trunk-l' | 'trunk-split' | 'tree';

export const AUTO_DUCT_LAYOUT_LABELS: Record<AutoDuctLayoutKind, string> = {
  plenum: 'Plenum + runouts',
  'trunk-straight': 'Straight trunk + branches',
  'trunk-l': 'Trunk with one turn + branches',
  'trunk-split': 'Split trunk + branches',
  tree: 'Optimised tree + branches',
};

/** The system's shape: rectangular throughout, a rectangular main with round branches, round, or the optimiser's choice per stretch. */
export type AutoDuctShape = ShapeMode;
/** New duct designs start with rectangular rigid ducts; other shapes remain explicit choices. */
export const DEFAULT_AUTO_DUCT_SHAPE: AutoDuctShape = 'rectangular';
export const AUTO_DUCT_SHAPE_LABELS: Record<AutoDuctShape, string> = { rectangular: 'Rectangular', rect: 'Rect + round', round: 'Round', optimal: 'Optimal' };

export interface AutoDuctRequest {
  unitId: string;
  /** Diffusers and grilles to serve (either service). */
  terminalIds: readonly string[];
  fanSpeed: FanSpeed;
  /** Airflow for a unit without data (m³/h). */
  airflowM3h?: number | null;
  layout: AutoDuctLayoutChoice;
  services: { supply: boolean; return: boolean };
  /** Replace the duct already on a collar (the run and its branches). */
  rebuildExisting: boolean;
  /** The system's shape (default: rectangular throughout). */
  shape?: AutoDuctShape;
  /** The drawing's walls: the ducts stay clear of them (a duct through a wall needs a sleeve and a reason). */
  walls?: ReadonlyArray<AutoDuctWall>;
  /** Room outlines: which room the unit and each terminal are in. */
  rooms?: ReadonlyArray<AutoDuctRoom>;
  /** Size by constant friction at these bases (per service); absent or null = the life-cycle optimum. */
  sizing?: AutoDuctSizingBases | null;
  /** Airflow per terminal set in the card (m³/h; null = an equal share), written to the terminals with the runs. */
  terminalAirflows?: Readonly<Record<string, number | null>>;
  /** The terminals' collars: each as it is set (absent), or all on their sides, or all on top (written with the runs). */
  collarEntry?: 'as-set' | DuctTerminalSpigotEntry;
  /** The pressure the fan meets outside these ducts (Pa): a return through the ceiling void (ceilingReturn.ts). */
  outsideEspPa?: number;
  /**
   * Whether a large service with no layout free of faults has layouts with fewer searched (default: yes). Not for a
   * rectangular design's second (generateAutoDuctInShape): it is weighed only where the first is no good.
   */
  searchFewerFaults?: boolean;
}

/** A terminal's collar as the card sets it (null: as it is). */
export function terminalWithCollar(element: HvacElement, entry: DuctTerminalSpigotEntry | null): HvacElement {
  const spec = readDuctTerminalSpec(element);
  if (!spec || !entry || (spec.spigotEntry ?? 'side') === entry) return element;
  const { spigotEntry: _was, ...raw } = (element.properties.terminal ?? {}) as Record<string, unknown>;
  return { ...element, properties: { ...element.properties, terminal: entry === 'top' ? { ...raw, spigotEntry: 'top' } : raw } };
}

/** Constant-friction bases by service. */
export type AutoDuctSizingBases = Partial<Record<DuctService, DuctSystemSizing>>;

/** A terminal's design airflow as the card sets it (an absent entry leaves the terminal's own). */
export function terminalWithAirflow(element: HvacElement, airflows: Readonly<Record<string, number | null>> | undefined): HvacElement {
  const spec = readDuctTerminalSpec(element);
  if (!spec || !airflows || !Object.prototype.hasOwnProperty.call(airflows, element.id)) return element;
  const value = airflows[element.id];
  const next = value !== null && value !== undefined && value > 0 ? value : null;
  if ((spec.designAirflowM3h ?? null) === next) return element;
  return { ...element, properties: { ...element.properties, terminal: { ...spec, designAirflowM3h: next } } };
}

/** A room as the auto layout sees it: its outline (mm). */
export interface AutoDuctRoom {
  id: string;
  vertices: Point2D[];
}

/**
 * A wall as the auto layout sees it: its centre line and thickness, the
 * height band it occupies and its construction (mm). Without a band it is full
 * height, as walls were before they had one.
 */
export type AutoDuctWall = DuctWallInput;

export interface AutoDuctTerminalReport {
  terminalId: string;
  label: string;
  airflowM3h: number;
  fixed: boolean;
  neckMm: number;
  neckVelocityMs: number;
  branchDiameterMm: number;
  runId: string | null;
}

export interface AutoDuctCandidateReport {
  layout: AutoDuctLayoutKind;
  label: string;
  /** Verified first cost (currency). */
  cost: number;
  espPa: number;
  errors: number;
  warnings: number;
}

export interface AutoDuctServiceResult {
  service: DuctService;
  layout: AutoDuctLayoutKind | null;
  airflowM3h: number;
  runs: HvacElement[];
  /** Existing runs on the collar this layout replaces. */
  removeIds: string[];
  terminals: AutoDuctTerminalReport[];
  /** Trunk / plenum sections, first to last. */
  trunkSections: Array<{ widthMm: number; heightMm: number; diameterMm?: number; airflowM3h: number }>;
  plans: DuctFabricationPlan[];
  /** Pressure along each terminal's path; the index path is what the fan must deliver. */
  pressure: ServicePressure | null;
  issues: AutoDuctIssue[];
  candidates: AutoDuctCandidateReport[];
  /** What the layout was built from, its trunk shape and its verified first cost. */
  label: string;
  shape: AutoDuctShape;
  cost: DuctCostBreakdown | null;
  /** Terminals whose plenum-box spigot the design turns, as they will be (applied with the runs). */
  terminalUpdates: HvacElement[];
  /** Sized by constant friction: every section, what set it, and the basis. */
  sizingReport?: DuctSystemSizingReport | null;
  /** The void far too shallow for its ducts: not searched (VOID_STOP_RATIO); what the void gives and what it needs. */
  voidShortfall?: VoidShortfall;
  /**
   * No layout: the terminals its reasons name (element ids), each list a cause: behind the collar, too much air for
   * the neck, no runout reaches it, under its main (Put it right moves them).
   */
  unreached?: { behind: string[]; overloaded: string[]; stranded: string[]; underMain: string[] };
}

/** A void too shallow for a service's ducts (Auto route says so before searching), in its own numbers. */
export interface VoidShortfall {
  service: DuctService;
  /** The soffit now, and the level it needs for the main and its runouts (mm above the floor; null: no main would do). */
  soffitMm: number;
  neededSoffitMm: number | null;
  /** The ducts' floor in the void: a rooftop unit's terminals' spigots and a gap above them, else its collar's bottom. */
  floorMm: number;
  floorAtTerminals: boolean;
  /** The duct height the void gives now (0: none). */
  heightMm: number;
  airflowM3h: number;
  /** The deepest duct that fits and how fast it would carry the air (null: the void takes none at all), and the trunk velocity limit (m/s). */
  deepest: DuctLeg | null;
  velocityMs: number | null;
  capMs: number;
  /** The shallowest main within the limit (null: none a void takes). */
  main: DuctLeg | null;
  /** What sets the level it needs: the main and its runouts, or its terminals' boxes. */
  binding: 'main' | 'terminals';
  /** Its terminals whose boxes do not fit under the soffit now (element ids). */
  terminalIds: string[];
  /** The ceiling's face under the void, where the building gives one (mm): the void is said from it. */
  ceilingFaceMm: number | null;
}

/** One whole design (every service), verified and priced. */
export interface AutoDuctDesign {
  key: string;
  label: string;
  services: AutoDuctServiceResult[];
  runs: HvacElement[];
  /** Terminals whose spigot the design turns, as they will be. */
  terminalUpdates: HvacElement[];
  /** Verified first cost, by item (currency). */
  cost: DuctCostBreakdown;
  firstCost: number;
  /** Supply + return index paths (Pa). */
  requiredEspPa: number;
  /** Present worth of the fan energy the pressure costs, and first cost + that. */
  energyCost: number;
  lifeCycleCost: number;
  errors: number;
  warnings: number;
  /** The sizing model's own life-cycle figure for the design (the certificate compares it). */
  modelLifeCycleCost: number;
}

export interface AutoDuctCertificate {
  /** Every tree was searched exactly (router within its terminal limit) and every size set is the catalogue optimum. */
  exact: boolean;
  trees: number;
  realised: number;
  solveMs: number;
  /** Of which: the tree router, and sizing + building + verifying the candidates (ms). */
  routerMs: number;
  sizingMs: number;
  /** Verified life-cycle cost of the chosen design over the model's (%), the geometry the realiser settled. */
  modelGapPct: number | null;
  /** Routing rounds the feasibility loop took after the first, and the unbuildable choices it ruled out. */
  rounds: number;
  cuts: number;
  /** More terminals than the exact search takes: routed in groups (exact within each group and between them). */
  grouped: boolean;
  /** The time budget ran out while the router still rated a failed tree cheaper than the best clean one. */
  timeLimited: boolean;
}

export interface AutoDuctResult {
  unitId: string;
  unitLabel: string;
  fanSpeed: FanSpeed;
  airflowM3h: number | null;
  /** Where the airflow came from: typed in, the unit's own Airflow field, or its manufacturer data. */
  airflowSource: 'entered' | 'unit' | 'manufacturer' | null;
  maxEspPa: number | null;
  /** Supply + return index paths (Pa), and what the fan meets outside the ducts (`outsideEspPa`). */
  requiredEspPa: number | null;
  /** The request's pressure outside the ducts (Pa; a return through the ceiling void): in every design's requiredEspPa. */
  outsideEspPa?: number;
  services: AutoDuctServiceResult[];
  runs: HvacElement[];
  removeIds: string[];
  /** Terminals the shown design turns the spigot of, as they will be (applied with the runs, one undo). */
  terminalUpdates: HvacElement[];
  issues: AutoDuctIssue[];
  /** Every verified design, the cost–pressure frontier's picks and the one shown. */
  designs: AutoDuctDesign[];
  picks: { cheapest: number; lifeCycle: number; quietest: number } | null;
  selected: number;
  /** Currency per pascal of fan pressure (present worth of the energy). */
  pricePerPa: number;
  currency: string;
  certificate: AutoDuctCertificate | null;
  /** Issues that hold whichever design is shown. */
  baseIssues: AutoDuctIssue[];
  /** Services with nothing to optimise (no collar, occupied, …), shown with every design. */
  staticServices: AutoDuctServiceResult[];
  /** The constant-friction bases the designs are sized at (linked at the system airflow); null = life-cycle optimum. */
  sizing: AutoDuctSizingBases | null;
  /** Terminals whose design airflow the card set, as they will be (applied with the runs, one undo). */
  terminalAirflowUpdates: HvacElement[];
  /** The shape the system was asked in (kept on its sizing record, so re-designs keep it). */
  shape: AutoDuctShape;
}

interface Candidate {
  layout: AutoDuctLayoutKind;
  runs: HvacElement[];
  notes: AutoDuctIssue[];
  /** Trunk legs crossing equipment (other units, terminal boxes), which the duct clash check does not cover. */
  obstacleHits: number;
  /** Extra cost for a compromise (a shortened fan outlet). */
  penalty?: number;
  terminalRuns: Map<string, string>;
  trunkSections: Array<{ widthMm: number; heightMm: number; airflowM3h: number }>;
  /** Terminal sides used by this seed; its tree and checks use the same ports. */
  terminals?: TerminalCtx[];
  terminalUpdates?: HvacElement[];
}

// ---- Branches (shared by every layout) ----

/**
 * The branch's points after its origin and its leg sections: all flex when the
 * terminal is close, else rigid round routed round the obstacles to a point a
 * runout's length in front of the spigot, then the flexible runout.
 */
function branchPath(
  ctx: ServiceCtx,
  origin: Extract<DuctDraftOrigin, { point: Point2D; direction: Point2D; bottomZ: number }>,
  terminal: TerminalCtx,
  build: Build,
): { points: DuctDraftPoint[]; legSizes: DuctLeg[] } {
  const { frame, settings } = ctx;
  const stub = branchStubMm(settings);
  const start = toLocal(frame, origin.point);
  const out = cardinal(dirToLocal(frame, origin.direction));
  const z = origin.bottomZ;
  const lipWorld = { x: terminal.port.lip.x, y: terminal.port.lip.y, z: terminal.port.lip.z - terminal.neck / 2 };
  const neckLeg = roundLeg(terminal.neck);
  const branchLeg = roundLeg(terminal.branch);
  const stubEnd = { x: start.x + out.x * stub, y: start.y + out.y * stub };
  const reachToLip = Math.hypot(terminal.lip.x - stubEnd.x, terminal.lip.y - stubEnd.y);
  const inFront = dot(sub(stubEnd, terminal.lip), terminal.normal) > terminal.neck;
  const allFlex = (): { points: DuctDraftPoint[]; legSizes: DuctLeg[] } => {
    if (terminal.branch !== terminal.neck) {
      build.notes.push({
        code: 'DU_AUTO_RUNOUT', severity: 'info', service: ctx.service, point: { x: terminal.port.lip.x, y: terminal.port.lip.y },
        message: `${terminal.element.label || 'Terminal'}: the runout stays at the Ø${terminal.neck} neck (Ø${terminal.branch} would suit ${Math.round(terminal.airflowM3h)} m³/h); a larger neck would be quieter.`,
      });
    }
    const stubWorld = toWorld(frame, stubEnd);
    return { points: [{ ...stubWorld, z }, lipWorld], legSizes: [neckLeg, neckLeg] };
  };
  const fit = flexFit(ctx, stubEnd, out, z, terminal);
  if (inFront && reachToLip <= ALL_FLEX_REACH_MM && flexOk(fit, terminal, settings)) return allFlex();
  const ratio = SMACNA_TABLE_3_1[settings.roundVelocityBand]?.ratio ?? 1.5;
  // The router reserves the straight flange neck separately; adding it to
  // the bend radius too would discard buildable corridors twice.
  const bendRadius = ratio * terminal.branch;
  const zTop = z + terminal.branch;
  const insulationMm = contextInsulationMm(ctx);
  const obstacles = obstaclesFor(ctx, terminal.branch / 2 + clearanceSkinMm(insulationMm) + ROUTE_CLEARANCE_MM, z - insulationMm, zTop + insulationMm, new Set(), build);
  // The bend-aware router pads obstacles by its elbow setback as well. Leave
  // enough straight beyond the damper to escape the parent's padded wall;
  // starting at the damper itself can be inside that padding.
  const routeStart = { x: stubEnd.x + out.x * bendRadius, y: stubEnd.y + out.y * bendRadius };
  const clearExit = obstacles.every((box) => box.id === origin.parentRunId || !segmentHitsBox(stubEnd, routeStart, box));
  let route: Point2D[] | null = null;
  let reduce = terminal.branch !== terminal.neck;
  for (const withReducer of reduce ? [true, false] : [false]) {
    // A larger branch needs a straight before the flex for its reducer.
    const endStraight = withReducer ? 700 : 150;
    for (const reach of RUNOUT_TARGETS_MM) {
      const end = { x: terminal.lip.x + terminal.normal.x * reach, y: terminal.lip.y + terminal.normal.y * reach };
      // From the end of the collar + damper, clear of the parent's wall.
      const found = clearExit ? findObstacleAwareOrthogonalRoute({
        start: routeStart, startDirection: out, end, endDirection: terminal.normal,
        startStraightMm: settings.elbowNeckMm, endStraightMm: endStraight, bendRadiusMm: bendRadius,
        obstacles, clearanceMm: 0, bendPenaltyMm: 1500,
      }) : null;
      if (found) { route = simplifyCollinear([start, stubEnd, ...found.points]); break; }
    }
    if (route) { reduce = withReducer; break; }
  }
  if (!route && fit.lengthMm <= settings.flexMaxLengthMm) return allFlex();
  if (!route) {
    // No clear route: square off the stub, then straight along the spigot's axis (the checks will report it).
    const end = { x: terminal.lip.x + terminal.normal.x * RUNOUT_TARGETS_MM[0]!, y: terminal.lip.y + terminal.normal.y * RUNOUT_TARGETS_MM[0]! };
    const corner = terminal.normal.x !== 0 ? { x: stubEnd.x, y: end.y } : { x: end.x, y: stubEnd.y };
    route = simplifyCollinear([start, stubEnd, corner, end]);
    reduce = false;
  }
  const rigid = route.slice(1);
  const legSizes: DuctLeg[] = rigid.map(() => branchLeg);
  // A larger rigid branch reduces to the spigot size before the flex (a round reducer).
  if (!reduce) legSizes.fill(neckLeg);
  if (reduce && rigid.length >= 1) {
    const last = rigid[rigid.length - 1]!;
    const before = route[route.length - 2]!;
    const length = Math.hypot(last.x - before.x, last.y - before.y);
    if (length >= 700) {
      const k = (length - 400) / length;
      rigid.splice(rigid.length - 1, 0, { x: before.x + (last.x - before.x) * k, y: before.y + (last.y - before.y) * k });
      legSizes.splice(legSizes.length - 1, 1, branchLeg, neckLeg);
    } else {
      legSizes[legSizes.length - 1] = neckLeg;
    }
  }
  return {
    points: [...rigid.map((point) => ({ ...toWorld(frame, point), z })), lipWorld],
    legSizes: [...legSizes, neckLeg],
  };
}

type PlacedOrigin = Extract<DuctDraftOrigin, { point: Point2D; direction: Point2D; bottomZ: number }>;

function placed(origin: DuctDraftOrigin | null): PlacedOrigin | null {
  return origin && origin.kind !== 'port' && origin.kind !== 'free' ? origin : null;
}

/** A branch from the origin `makeOrigin` gives for its first section (a spigot's height depends on it). */
function buildBranch(ctx: ServiceCtx, makeOrigin: (first: DuctLeg) => DuctDraftOrigin | null, terminal: TerminalCtx, scene: HvacElement[], build: Build): HvacElement | null {
  const choices = [terminal, ...(terminal.variants ?? []).filter((variant) => variant.spec.spigotSide !== terminal.spec.spigotSide)];
  let best: { run: HvacElement; terminal: TerminalCtx; notes: AutoDuctIssue[]; errors: number; warnings: number; length: number; pressure: number } | null = null;
  for (const choice of choices) {
    const trial: Build = { extra: build.extra, notes: [] };
    const run = buildBranchForSide(ctx, makeOrigin, choice, withReplaced(scene, [choice.element]), trial);
    if (!run) continue;
    const spec = readDuctRunSpec(run)!;
    const plan = planDuctRunSpec(run.id, spec, { settings: ctx.settings, scene: [...withReplaced(scene, [choice.element]), run] });
    const issues = [...plan.issues, ...trial.notes];
    const ownPlenum = terminalBoxOf(choice.element);
    const crossesOwnPlenum = ownPlenum && ductBoxesOf(plan).some(body => boxesOverlap(body, ownPlenum));
    const errors = issues.filter((issue) => issue.severity === 'error').length + (crossesOwnPlenum ? 1 : 0);
    const warnings = issues.filter((issue) => issue.severity === 'warning').length;
    // A valid placed spigot can still force a curled runout. Compare every
    // feasible side using actual fabricated length, including curved flex,
    // rather than stopping at the first side without a fabrication error.
    const length = plan.pieces.reduce((sum, piece) => sum + piece.lengthMm, 0);
    const pressure = systemPressure([plan], new Map([[choice.element.id, choice.airflowM3h]]), ctx.settings, ctx.service).indexPa;
    const better = !best || errors < best.errors || (errors === best.errors && (warnings < best.warnings
      || (warnings === best.warnings && (length < best.length - 0.5 || (Math.abs(length - best.length) <= 0.5 && pressure < best.pressure - 1e-6)))));
    if (better) best = { run, terminal: choice, notes: trial.notes, errors, warnings, length, pressure };
  }
  if (!best) return null;
  build.notes.push(...best.notes);
  (build.terminals ??= new Map()).set(terminal.element.id, best.terminal);
  addRunObstacles(ctx, build, best.run);
  return best.run;
}

function buildBranchForSide(ctx: ServiceCtx, makeOrigin: (first: DuctLeg) => DuctDraftOrigin | null, terminal: TerminalCtx, scene: HvacElement[], build: Build): HvacElement | null {
  let origin = placed(makeOrigin(roundLeg(terminal.branch)));
  if (!origin) return null;
  const notes = build.notes.length;
  let path = branchPath(ctx, origin, terminal, build);
  const first = path.legSizes[0]!;
  if ((first.diameterMm ?? first.widthMm) !== terminal.branch) {
    const again = placed(makeOrigin(first));
    if (again) {
      build.notes.length = notes;
      origin = again;
      path = branchPath(ctx, origin, terminal, build);
    }
  }
  const branch = buildDuctRunDraft({
    origin, points: path.points, legSizes: path.legSizes,
    construction: ctx.construction, insulationThicknessMm: contextInsulationMm(ctx),
    end: { kind: 'terminal', terminalId: terminal.element.id, portId: terminal.port.portId, flex: true },
  }, ctx.ids(), scene).element;
  return branch;
}

function candidateTerminalSides(ctx: ServiceCtx, build: Build): Pick<Candidate, 'terminals' | 'terminalUpdates'> {
  const terminals = ctx.terminals.map((terminal) => build.terminals?.get(terminal.element.id) ?? terminal);
  return { terminals, terminalUpdates: terminals.filter((terminal) => terminal.turnedTo !== undefined).map((terminal) => terminal.element) };
}

// ---- Plenum + runouts ----

const PLENUM_NECK_MM = 400;
const PLENUM_MAX_TERMINALS = 4;
const PLENUM_MAX_REACH_MM = 4000;
/** Places a plenum spigot is tried at along its face (mm). */
const PLENUM_SPIGOT_STEP_MM = 25;

function plenumCandidate(ctx: ServiceCtx): Candidate | null {
  const { terminals, port, settings, frame } = ctx;
  if (terminals.length > PLENUM_MAX_TERMINALS) return null;
  const biggest = Math.max(...terminals.map((terminal) => terminal.branch));
  const collar: DuctLeg = { widthMm: port.widthMm, heightMm: port.heightMm };
  // A box with room for the spigots (practice sizes, see defaultPlenumSize): two a face once there are three or more.
  const pitch = biggest + 100;
  const perFace = terminals.length >= 3 ? 2 : 1;
  const width = roundUp(Math.max(port.widthMm + 200, perFace * pitch + 100), ductRectStepMm(settings));
  const height = roundUp(Math.max(port.heightMm, biggest + 100), ductRectStepMm(settings));
  const length = roundUp(Math.max(500, perFace * pitch + 100));
  if (height > ctx.maxHeightMm) return null;
  const back = PLENUM_NECK_MM;
  const endX = back + length;
  if (terminals.some((terminal) => Math.hypot(terminal.lip.x - endX, terminal.lip.y) > PLENUM_MAX_REACH_MM)) return null;
  const stub = branchStubMm(settings);
  const margin = 50;
  type Spigot = { terminal: TerminalCtx; face: DuctSpigotFace; alongMm: number; acrossMm: number };
  const spigots: Spigot[] = [];
  /**
   * The best spigot for this terminal on a face: each place along it (every
   * PLENUM_SPIGOT_STEP_MM, clear of the face's other spigot) and each of the
   * terminal's collar sides with room in front, scored by its runout as the
   * planner draws it — a clean bend within the flex length, the shortest;
   * else the nearest to clean. Null where the face is full.
   */
  const option = (terminal: TerminalCtx, face: DuctSpigotFace) => {
    const taken = spigots.filter((spigot) => spigot.face === face);
    if (taken.length >= 2) return null;
    const span = face === 'end' ? width : length;
    const sides = [terminal, ...(terminal.variants ?? []).filter((variant) => variant.spec.spigotSide !== terminal.spec.spigotSide)];
    let best: { spigot: Spigot; score: number } | null = null;
    for (const side of sides) {
      const r = side.branch / 2;
      for (let at = margin + r; at <= span - margin - r + 1e-6; at += PLENUM_SPIGOT_STEP_MM) {
        const clash = taken.some((other) => Math.abs(at - (face === 'end' ? other.acrossMm + width / 2 : other.alongMm)) < (other.terminal.branch + side.branch) / 2 + margin - 1e-6);
        if (clash) continue;
        const stubEnd = face === 'end' ? { x: endX + stub, y: at - width / 2 }
          : { x: back + at, y: (face === 'left' ? 1 : -1) * (width / 2 + stub) };
        const out = face === 'end' ? { x: 1, y: 0 } : { x: 0, y: face === 'left' ? 1 : -1 };
        const fit = flexFit(ctx, stubEnd, out, ctx.bottomZ + height / 2 - side.neck / 2, side);
        const front = { x: side.lip.x + side.normal.x * RUNOUT_TARGETS_MM[0]!, y: side.lip.y + side.normal.y * RUNOUT_TARGETS_MM[0]! };
        const wall = { x: stubEnd.x - out.x * stub, y: stubEnd.y - out.y * stub };
        // The collar + damper are not routed: a stub into a pipe or a unit rules the place out.
        const blocked = stretchBlocked(ctx, wall, stubEnd, side.branch, ctx.bottomZ + height / 2 - side.branch / 2, new Set([side.element.id, ...behindCollarOf(ctx)]));
        // Not clean: the nearest to clean first (how far its bend falls short of one diameter, how far it is over
        // the flex length), then the nearest to the terminal's front (where a rigid branch would hand over).
        const shortfall = Math.max(0, side.neck + 2 - fit.radiusMm) + Math.max(0, fit.lengthMm - settings.flexMaxLengthMm);
        const score = (blocked ? 20000 : 0) + (flexOk(fit, side, settings) ? fit.lengthMm
          : 3000 + 10 * shortfall + Math.abs(front.x - stubEnd.x) + Math.abs(front.y - stubEnd.y));
        if (!best || score < best.score - 1e-6) best = { spigot: { terminal: side, face, alongMm: face === 'end' ? 0 : at, acrossMm: face === 'end' ? at - width / 2 : 0 }, score };
      }
    }
    return best;
  };
  for (const terminal of [...terminals].sort((a, b) => Math.hypot(b.lip.x - endX, b.lip.y) - Math.hypot(a.lip.x - endX, a.lip.y))) {
    const options = (['end', 'left', 'right'] as const).map((face) => option(terminal, face)).filter((entry): entry is NonNullable<typeof entry> => entry !== null);
    if (!options.length) return null;
    spigots.push(options.sort((a, b) => a.score - b.score)[0]!.spigot);
  }
  const endPoint = toWorld(frame, { x: PLENUM_NECK_MM + length, y: 0 });
  const plenum = buildDuctRunDraftElement({
    port, points: [{ ...endPoint, z: ctx.bottomZ }], legSizes: [collar], construction: ctx.construction, insulationThicknessMm: contextInsulationMm(ctx),
    end: { kind: 'plenum', widthMm: width, heightMm: height, lengthMm: length },
  }, ctx.ids());
  const fit = checkSpigotFit({ widthMm: width, heightMm: height, lengthMm: length },
    spigots.map((spigot) => ({ branchId: spigot.terminal.element.id, face: spigot.face, alongMm: spigot.alongMm, acrossMm: spigot.acrossMm, openingMm: spigot.terminal.branch })));
  if (fit.some((issue) => issue.code === 'DU_SPIGOT_CLASH')) return null;
  const scene = [...ctx.baseScene, plenum];
  const runs: HvacElement[] = [plenum];
  const terminalRuns = new Map<string, string>();
  const build = newBuild();
  addRunObstacles(ctx, build, plenum);
  // The plenum box itself.
  build.extra.push({ ...boxToLocal(frame, [toWorld(frame, { x: PLENUM_NECK_MM, y: -width / 2 }), toWorld(frame, { x: PLENUM_NECK_MM + length, y: width / 2 })], 0, plenum.id), zMin: ctx.bottomZ, zMax: ctx.bottomZ + height });
  for (const spigot of spigots) {
    const branch = buildBranch(ctx, (first) => spigotOrigin(plenum, settings, { face: spigot.face, alongMm: spigot.alongMm, acrossMm: spigot.acrossMm, style: 'spin-in', vcd: true }, first), spigot.terminal, scene, build);
    if (!branch) return null;
    runs.push(branch);
    terminalRuns.set(spigot.terminal.element.id, branch.id);
  }
  return { layout: 'plenum', runs, terminalRuns, notes: build.notes, obstacleHits: 0, trunkSections: [{ widthMm: width, heightMm: height, airflowM3h: ctx.airflowM3h }], ...candidateTerminalSides(ctx, build) };
}

// ---- Trunks ----

interface TapPlan { terminal: TerminalCtx; legIndex: number; station: number; side: DuctSide }

interface TrunkRunPlan {
  /** Vertices in the local frame; the first is the run's start. */
  vertices: Point2D[];
  /** Length at the start of leg 0 where no take-off may go (exit straight, split outlet). */
  startClearMm: number;
  terminals: TerminalCtx[];
}

function tapWindowMm(terminal: TerminalCtx, settings: DuctDesignSettings): number {
  return terminal.branch + 2 * settings.tapWindowMarginMm;
}

/**
 * Take-off stations on a trunk polyline: choose the terminal inlet and its
 * nearest feasible leg together, then keep each window clear of the start,
 * elbows, end and neighbouring windows. The last leg ends just past its last tap.
 */
export function placeTaps(
  plan: TrunkRunPlan,
  widthMm: number,
  settings: DuctDesignSettings,
  stubBlocked: (wall: Point2D, end: Point2D, terminal: TerminalCtx) => boolean = () => false,
  alternateStations: (start: Point2D, direction: Point2D, terminal: TerminalCtx) => number[] = () => [],
): { taps: TapPlan[]; vertices: Point2D[] } | null {
  const { vertices } = plan;
  const legs = vertices.slice(1).map((end, index) => {
    const start = vertices[index]!;
    const length = Math.hypot(end.x - start.x, end.y - start.y);
    return { start, direction: { x: (end.x - start.x) / length, y: (end.y - start.y) / length }, length };
  });
  const setback = settings.elbowCentrelineRatio * widthMm + settings.elbowNeckMm + 50;
  const lastIndex = legs.length - 1;
  const intervals = legs.map((leg, index) => ({
    from: index === 0 ? plan.startClearMm : setback,
    to: index === lastIndex ? Number.POSITIVE_INFINITY : leg.length - setback,
  }));
  const taps: TapPlan[] = [];
  for (const terminal of plan.terminals) {
    let best: { tap: TapPlan; cost: number } | null = null;
    // Project every permitted inlet, not just the placed one. Rotating only
    // after selecting a tap leaves that tap displaced along the main, or on
    // a more distant leg, to suit an inlet the branch no longer uses.
    const variants = terminal.variants?.length ? terminal.variants : [terminal];
    for (const variant of variants) {
      const choice = { ...variant, variants: terminal.variants };
      const front = { x: choice.lip.x + choice.normal.x * RUNOUT_TARGETS_MM[0]!, y: choice.lip.y + choice.normal.y * RUNOUT_TARGETS_MM[0]! };
      legs.forEach((leg, legIndex) => {
        const { from, to } = intervals[legIndex]!;
        if (to - from < tapWindowMm(choice, settings)) return;
        const along = dot(sub(front, leg.start), leg.direction);
        const bounded = (value: number) => Math.min(Math.max(value, from + tapWindowMm(choice, settings) / 2), to - tapWindowMm(choice, settings) / 2);
        const stations = [...new Set([bounded(along), ...alternateStations(leg.start, leg.direction, choice).map(bounded)])];
        for (const station of stations) {
          const point = { x: leg.start.x + leg.direction.x * station, y: leg.start.y + leg.direction.y * station };
          const normal = legNormal(leg.direction);
          const across = dot(sub(choice.lip, point), normal);
          // A spigot facing away from the trunk needs the branch to go round it.
          const facing = dot(choice.normal, normal) * Math.sign(across || 1) < 0 ? 0 : 1500;
          const side = across >= 0 ? 1 : -1;
          const wall = { x: point.x + normal.x * side * (widthMm / 2), y: point.y + normal.y * side * (widthMm / 2) };
          const stubEnd = { x: wall.x + normal.x * side * branchStubMm(settings), y: wall.y + normal.y * side * branchStubMm(settings) };
          const blocked = stubBlocked(wall, stubEnd, choice) ? 20000 : 0;
          const cost = Math.abs(along - station) + Math.abs(across) + facing + blocked;
          const keepsPlacedSide = choice.turnedTo === undefined && best?.tap.terminal.turnedTo !== undefined;
          if (!best || cost < best.cost - 1e-6 || (Math.abs(cost - best.cost) <= 1e-6 && keepsPlacedSide)) {
            best = { tap: { terminal: choice, legIndex, station, side }, cost };
          }
        }
      });
    }
    if (!best) return null;
    taps.push((best as { tap: TapPlan }).tap);
  }
  // Space the windows along each leg (either wall counts: the joints between them do).
  // Take-offs that would overlap are spread evenly about where they want to be,
  // so opposite take-offs each move a little rather than one moving a lot.
  const gapOf = (first: TapPlan, second: TapPlan) => (tapWindowMm(first.terminal, settings) + tapWindowMm(second.terminal, settings)) / 2 + 100;
  const layout = (group: TapPlan[], desired: number[]) => {
    const offsets = [0];
    for (let index = 1; index < group.length; index += 1) offsets.push(offsets[index - 1]! + gapOf(group[index - 1]!, group[index]!));
    const shift = desired.reduce((total, value) => total + value, 0) / desired.length - offsets.reduce((total, value) => total + value, 0) / offsets.length;
    return offsets.map((offset) => offset + shift);
  };
  for (let legIndex = 0; legIndex < legs.length; legIndex += 1) {
    const onLeg = taps.filter((tap) => tap.legIndex === legIndex).sort((a, b) => a.station - b.station);
    const clusters: Array<{ taps: TapPlan[]; desired: number[] }> = [];
    for (const tap of onLeg) {
      clusters.push({ taps: [tap], desired: [tap.station] });
      while (clusters.length >= 2) {
        const last = clusters[clusters.length - 1]!;
        const previous = clusters[clusters.length - 2]!;
        const previousAt = layout(previous.taps, previous.desired);
        const lastAt = layout(last.taps, last.desired);
        if (lastAt[0]! - previousAt[previousAt.length - 1]! >= gapOf(previous.taps[previous.taps.length - 1]!, last.taps[0]!) - 1e-6) break;
        clusters.splice(clusters.length - 2, 2, { taps: [...previous.taps, ...last.taps], desired: [...previous.desired, ...last.desired] });
      }
    }
    const { from, to } = intervals[legIndex]!;
    for (const cluster of clusters) {
      let positions = layout(cluster.taps, cluster.desired);
      const low = from + tapWindowMm(cluster.taps[0]!.terminal, settings) / 2 - positions[0]!;
      if (low > 0) positions = positions.map((position) => position + low);
      if (Number.isFinite(to)) {
        const high = positions[positions.length - 1]! + tapWindowMm(cluster.taps[cluster.taps.length - 1]!.terminal, settings) / 2 - to;
        if (high > 0) positions = positions.map((position) => position - high);
      }
      cluster.taps.forEach((tap, index) => { tap.station = positions[index]!; });
    }
    // Equal spacing can move a previously clear takeoff back behind its own
    // terminal. Translate the packed cluster within its neighbouring windows
    // to the nearest clear visibility event; preserve every internal gap.
    const leg = legs[legIndex]!;
    const normal = legNormal(leg.direction);
    const blockedAt = (tap: TapPlan, station: number) => {
      const wall = { x: leg.start.x + leg.direction.x * station + normal.x * tap.side * widthMm / 2,
        y: leg.start.y + leg.direction.y * station + normal.y * tap.side * widthMm / 2 };
      const end = { x: wall.x + normal.x * tap.side * branchStubMm(settings), y: wall.y + normal.y * tap.side * branchStubMm(settings) };
      return stubBlocked(wall, end, tap.terminal);
    };
    for (const cluster of clusters) {
      if (!cluster.taps.some(tap => blockedAt(tap, tap.station))) continue;
      const first = cluster.taps[0]!; const last = cluster.taps.at(-1)!;
      const previous = onLeg[onLeg.indexOf(first) - 1]; const next = onLeg[onLeg.indexOf(last) + 1];
      const low = Math.max(from + tapWindowMm(first.terminal, settings) / 2,
        previous ? previous.station + gapOf(previous, first) : -Infinity) - first.station;
      const high = Math.min(to - tapWindowMm(last.terminal, settings) / 2,
        next ? next.station - gapOf(last, next) : Infinity) - last.station;
      const shifts = [...new Set([0, ...cluster.taps.flatMap(tap => alternateStations(leg.start, leg.direction, tap.terminal).map(station => station - tap.station))])]
        .filter(shift => shift >= low - 1e-6 && shift <= high + 1e-6);
      let best = { shift: 0, cost: Infinity };
      for (const shift of shifts) {
        const blocked = cluster.taps.filter(tap => blockedAt(tap, tap.station + shift)).length;
        const cost = blocked * 20000 + Math.abs(shift) * cluster.taps.length;
        if (cost < best.cost) best = { shift, cost };
      }
      for (const tap of cluster.taps) tap.station += best.shift;
    }
    if (onLeg.some((tap) => tap.station - tapWindowMm(tap.terminal, settings) / 2 < from - 1
      || (Number.isFinite(to) && tap.station + tapWindowMm(tap.terminal, settings) / 2 > to + 1))) return null;
  }
  // Trim the open last leg to just past its last take-off (end cap clearance).
  const lastTaps = taps.filter((tap) => tap.legIndex === lastIndex);
  const lastLeg = legs[lastIndex]!;
  const reach = lastTaps.length
    ? Math.max(...lastTaps.map((tap) => tap.station + tapWindowMm(tap.terminal, settings) / 2)) + 250
    : intervals[lastIndex]!.from + 300;
  const trimmed = [...vertices];
  trimmed[trimmed.length - 1] = { x: lastLeg.start.x + lastLeg.direction.x * reach, y: lastLeg.start.y + lastLeg.direction.y * reach };
  return { taps, vertices: trimmed };
}

/**
 * Sections along a trunk: each stretch carries the airflow of the take-offs
 * downstream of it. The width steps down (a reducer half way between two
 * take-offs) only when it falls by the reducer step.
 */
function sizeTrunk(
  ctx: ServiceCtx,
  vertices: Point2D[],
  taps: TapPlan[],
  heightMm: number,
  totalAirflow: number,
  minFirstWidthMm = 0,
): { vertices: Point2D[]; legSizes: DuctLeg[]; taps: TapPlan[]; sections: Array<{ widthMm: number; heightMm: number; airflowM3h: number }> } {
  const { settings } = ctx;
  const limits = sizingLimits(settings, ctx.service, 'trunk');
  const widthFor = (airflow: number) => sizeRectangular(Math.max(airflow, 1), heightMm, limits, { stepMm: ductRectStepMm(settings), minWidthMm: heightMm, maxAspect: 4, maxHeightMm: heightMm }).widthMm;
  const legs = vertices.slice(1).map((end, index) => {
    const start = vertices[index]!;
    return { start, end, length: Math.hypot(end.x - start.x, end.y - start.y) };
  });
  const offsets = legs.reduce<number[]>((acc, leg, index) => [...acc, acc[index]! + leg.length], [0]);
  const at = (tap: TapPlan) => offsets[tap.legIndex]! + tap.station;
  const ordered = [...taps].sort((a, b) => at(a) - at(b));
  const taper = Math.tan((settings.transitionTaperDeg * Math.PI) / 180);
  let width = Math.max(widthFor(totalAirflow), minFirstWidthMm);
  let remaining = totalAirflow;
  const sections = [{ widthMm: width, heightMm, airflowM3h: totalAirflow }];
  const reducers: Array<{ distance: number; width: number }> = [];
  ordered.forEach((tap, index) => {
    remaining -= tap.terminal.airflowM3h;
    const next = ordered[index + 1];
    if (!next) return;
    const target = widthFor(remaining);
    if (width - target < settings.autoReducerStepMm) return;
    const mid = (at(tap) + at(next)) / 2;
    const transition = (width - target) / 2 / taper;
    // Keep the reducer off the take-off windows and off the elbows.
    const clearOfTaps = at(next) - at(tap) >= tapWindowMm(tap.terminal, settings) / 2 + tapWindowMm(next.terminal, settings) / 2 + transition + 100;
    const legIndex = offsets.findIndex((offset, k) => k < legs.length && mid >= offset && mid <= offsets[k + 1]!);
    const leg = legs[legIndex];
    const setback = settings.elbowCentrelineRatio * width + settings.elbowNeckMm;
    const onStraight = leg !== undefined && mid - offsets[legIndex]! > setback && offsets[legIndex + 1]! - mid > setback + transition;
    if (!clearOfTaps || !onStraight) return;
    reducers.push({ distance: mid, width: target });
    width = target;
    sections.push({ widthMm: target, heightMm, airflowM3h: remaining });
  });
  // Rebuild the polyline with the reducers as collinear vertices.
  const out: Point2D[] = [vertices[0]!];
  const legSizes: DuctLeg[] = [];
  let currentWidth = sections[0]!.widthMm;
  const newTaps: TapPlan[] = [];
  const legStartIndex: number[] = [];
  legs.forEach((leg, index) => {
    const direction = { x: (leg.end.x - leg.start.x) / leg.length, y: (leg.end.y - leg.start.y) / leg.length };
    legStartIndex.push(legSizes.length);
    for (const reducer of reducers.filter((r) => r.distance > offsets[index]! && r.distance < offsets[index + 1]!)) {
      const along = reducer.distance - offsets[index]!;
      out.push({ x: leg.start.x + direction.x * along, y: leg.start.y + direction.y * along });
      legSizes.push({ widthMm: currentWidth, heightMm });
      currentWidth = reducer.width;
    }
    out.push(leg.end);
    legSizes.push({ widthMm: currentWidth, heightMm });
  });
  // Re-express each take-off on the split legs.
  for (const tap of taps) {
    const distance = at(tap);
    let legIndex = legStartIndex[tap.legIndex]!;
    let start = offsets[tap.legIndex]!;
    for (const reducer of reducers) {
      if (reducer.distance > offsets[tap.legIndex]! && reducer.distance < distance) {
        legIndex += 1;
        start = reducer.distance;
      }
    }
    newTaps.push({ ...tap, legIndex, station: distance - start });
  }
  return { vertices: out, legSizes, taps: newTaps, sections };
}

/** What feeds the collar from behind (ServiceCtx.behindCollar): the unit's casing at least. */
function behindCollarOf(ctx: ServiceCtx): ReadonlySet<string> {
  return ctx.behindCollar ?? new Set([ctx.unitId]);
}

function trunkObstacleHits(ctx: ServiceCtx, vertices: readonly Point2D[], widthMm: number, heightMm: number): number {
  const insulationMm = contextInsulationMm(ctx);
  return polylineHits(ctx, vertices, widthMm / 2 + clearanceSkinMm(insulationMm) + ROUTE_CLEARANCE_MM,
    ctx.bottomZ - insulationMm, ctx.bottomZ + heightMm + insulationMm, behindCollarOf(ctx));
}

function trunkHeight(ctx: ServiceCtx, terminals: readonly TerminalCtx[]): number {
  const biggest = Math.max(...terminals.map((terminal) => terminal.branch));
  // A spin-in fits the side wall: the trunk is at least the branch + 50 mm high.
  const minimum = roundUp(Math.max(ctx.port.heightMm, biggest + 50), ductRectStepMm(ctx.settings));
  const limits = sizingLimits(ctx.settings, ctx.service, 'trunk');
  const sized = sizeRectangular(ctx.airflowM3h, minimum, limits, { stepMm: ductRectStepMm(ctx.settings), minWidthMm: minimum, maxAspect: 4, maxHeightMm: Math.max(minimum, ctx.maxHeightMm) });
  return sized.heightMm;
}

function exitLengthMm(port: DuctAirPort): number {
  // A packaged unit's collar in the void: its fan's outlet is behind it, at the unit (the drop through the curb, which
  // the maker's fan rating includes, or the rise outside the wall); here only the straight its transition needs.
  if (port.lead) return SHORT_FAN_OUTLET_MM;
  // Fan outlet: about 2.5 equivalent diameters of straight duct before the first fitting (practice).
  return roundUp(Math.max(900, 2.5 * equivalentDiameterMm({ widthMm: port.widthMm, heightMm: port.heightMm })));
}

/** Builds one trunk run (and its take-off branches) from its plan; `origin` null = from the unit collar. */
function buildTrunkRun(
  ctx: ServiceCtx,
  plan: TrunkRunPlan,
  heightMm: number,
  origin: DuctDraftOrigin | null,
  scene: HvacElement[],
  end: 'end-cap' | DuctSplitStyle,
  build: Build,
  minFirstWidthMm = 0,
  split: { share?: number | null; throatRatio?: number } = {},
): ({ run: HvacElement; branches: HvacElement[]; terminalRuns: Map<string, string>; sections: Array<{ widthMm: number; heightMm: number; airflowM3h: number }>; hits: number; notes: AutoDuctIssue[] } & Pick<Candidate, 'terminals' | 'terminalUpdates'>) | null {
  const airflow = plan.terminals.reduce((total, terminal) => total + terminal.airflowM3h, 0);
  const bottomZ = origin && origin.kind !== 'port' && origin.kind !== 'free' ? origin.bottomZ : ctx.bottomZ;
  const insulationMm = contextInsulationMm(ctx);
  const clearanceMm = clearanceSkinMm(insulationMm) + ROUTE_CLEARANCE_MM;
  const stubBlocked = (wall: Point2D, stubEnd: Point2D, terminal: TerminalCtx) => {
    const ignored = behindCollarOf(ctx);
    if (stretchBlocked(ctx, wall, stubEnd, terminal.branch, bottomZ, ignored)) return true;
    const delta = sub(stubEnd, wall);
    const length = Math.hypot(delta.x, delta.y) || 1;
    const out = { x: delta.x / length, y: delta.y / length };
    if (dot(sub(stubEnd, terminal.lip), terminal.normal) > terminal.neck
      && flexOk(flexFit(ctx, stubEnd, out, bottomZ, terminal), terminal, ctx.settings)) return false;
    const radius = (SMACNA_TABLE_3_1[ctx.settings.roundVelocityBand]?.ratio ?? 1.5) * terminal.branch + ctx.settings.elbowNeckMm;
    const routeStart = { x: stubEnd.x + out.x * radius, y: stubEnd.y + out.y * radius };
    return segmentBlocked(ctx, stubEnd, routeStart, terminal.branch / 2 + clearanceMm + radius, bottomZ - insulationMm, bottomZ + terminal.branch + insulationMm, ignored);
  };
  // Takeoff stations are visibility events at solid boundaries. A terminal's
  // own plenum must remain an obstacle: a short stub aimed at its centre can
  // otherwise pierce the box before the route has room for its first elbow.
  // The same leg and terminal are asked again while take-offs are spread: work them out once.
  const stationsOf = new Map<string, number[]>();
  const alternateStations = (start: Point2D, direction: Point2D, terminal: TerminalCtx) => {
    const key = `${start.x},${start.y},${direction.x},${direction.y},${terminal.branch}`;
    const known = stationsOf.get(key);
    if (known) return known;
    const radius = (SMACNA_TABLE_3_1[ctx.settings.roundVelocityBand]?.ratio ?? 1.5) * terminal.branch + ctx.settings.elbowNeckMm;
    const pad = terminal.branch / 2 + clearanceMm + 1 + radius;
    const stations = ctx.obstacles.filter(body => body.id !== ctx.unitId && body.zMax > bottomZ - insulationMm && body.zMin < bottomZ + terminal.branch + insulationMm)
      .flatMap(body => {
        const corners = [{ x: body.minX, y: body.minY }, { x: body.minX, y: body.maxY },
          { x: body.maxX, y: body.minY }, { x: body.maxX, y: body.maxY }].map(point => dot(sub(point, start), direction));
        return [Math.min(...corners) - pad, Math.max(...corners) + pad];
      });
    stationsOf.set(key, stations);
    return stations;
  };
  const placed = end !== 'end-cap' ? { taps: [] as TapPlan[], vertices: plan.vertices } : placeTaps(plan, sizeRectangular(airflow, heightMm, sizingLimits(ctx.settings, ctx.service, 'trunk'), { stepMm: ductRectStepMm(ctx.settings), minWidthMm: heightMm, maxHeightMm: heightMm }).widthMm, ctx.settings, stubBlocked, ctx.tapStations === 'at-terminals' ? undefined : alternateStations);
  if (!placed) return null;
  const sized = sizeTrunk(ctx, placed.vertices, placed.taps, heightMm, airflow, minFirstWidthMm);
  const points = sized.vertices.slice(1).map((point) => ({ ...toWorld(ctx.frame, point), z: origin && origin.kind !== 'port' && origin.kind !== 'free' ? origin.bottomZ : ctx.bottomZ }));
  let run = buildDuctRunDraftElement({
    ...(origin ? { origin } : { port: ctx.port }), points, legSizes: sized.legSizes, construction: ctx.construction, insulationThicknessMm: insulationMm,
    end: 'end-cap',
  }, ctx.ids());
  if (end !== 'end-cap') run = ductRunElementWithSpec(run, { ...readDuctRunSpec(run)!, end: splitEnd(end, 90, split.share ?? null, false, split.throatRatio) });
  const withRun = [...scene, run];
  addRunObstacles(ctx, build, run);
  const branches: HvacElement[] = [];
  const terminalRuns = new Map<string, string>();
  // (The run off a packaged unit's collar starts with its connection's legs: the trunk's legs come after them.)
  const lead = origin ? 0 : ctx.port.lead?.legs.length ?? 0;
  for (const tap of [...sized.taps].sort((a, b) => a.legIndex - b.legIndex || a.station - b.station)) {
    const branch = buildBranch(ctx, (first) => tapOrigin(run, ctx.settings, { legIndex: tap.legIndex + lead, stationMm: tap.station, side: tap.side, style: 'spin-in', vcd: true }, first), tap.terminal, withRun, build);
    if (!branch) return null;
    branches.push(branch);
    terminalRuns.set(tap.terminal.element.id, branch.id);
  }
  return { run, branches, terminalRuns, sections: sized.sections, hits: trunkObstacleHits(ctx, sized.vertices, sized.sections[0]!.widthMm, heightMm), notes: build.notes, ...candidateTerminalSides(ctx, build) };
}

/**
 * Why a duct in the service's way at its level cannot be crossed: the least duct a service carries past a main
 * (200 x 150, flattened no further) under it and over it; null where one would fit, or crossovers are off.
 */
function noCrossoverReason(ctx: ServiceCtx): string | null {
  const room = ctx.crossovers;
  if (!room) return null;
  const least = { widthMm: 200, heightMm: 150 };
  for (const duct of room.ducts) {
    if (!(duct.bottomZ < ctx.bottomZ + least.heightMm + DUCT_CROSSING_GAP_MM && duct.topZ > ctx.bottomZ - DUCT_CROSSING_GAP_MM)) continue;
    const made = planDuctCrossing(least, { crossedBottomZ: duct.bottomZ, crossedTopZ: duct.topZ, soffitZ: room.soffitZ, floorZ: room.floorZ, levelZ: ctx.bottomZ, insulationMm: room.insulationMm }, ctx.settings);
    if (!made.ok) return `no crossover fits past the duct in the way: ${made.reason}`;
  }
  return null;
}

function trunkCandidatesAt(ctx: ServiceCtx, exit: number): Candidate[] {
  const { terminals, settings } = ctx;
  const height = trunkHeight(ctx, terminals);
  if (height > ctx.maxHeightMm) return [];
  const width = sizeRectangular(ctx.airflowM3h, height, sizingLimits(settings, ctx.service, 'trunk'), { stepMm: ductRectStepMm(settings), minWidthMm: height, maxHeightMm: height }).widthMm;
  const turnSetback = settings.elbowCentrelineRatio * width + settings.elbowNeckMm;
  const out: Candidate[] = [];
  const far = 1e5;
  const push = (layout: AutoDuctLayoutKind, built: ReturnType<typeof buildTrunkRun>) => {
    if (!built) return;
    out.push({ layout, runs: [built.run, ...built.branches], terminalRuns: built.terminalRuns, notes: built.notes, obstacleHits: built.hits, trunkSections: built.sections, terminals: built.terminals, terminalUpdates: built.terminalUpdates });
  };
  // Straight along the collar's normal.
  push('trunk-straight', buildTrunkRun(ctx, { vertices: [{ x: 0, y: 0 }, { x: far, y: 0 }], startClearMm: exit, terminals }, height, null, ctx.baseScene, 'end-cap', newBuild()));
  // One turn along the terminals' row: the trunk runs a branch's reach in
  // front of (or behind) the spigots, so each take-off meets its terminal square.
  const reach = branchStubMm(settings) + 1000;
  const lines: number[] = [];
  for (const terminal of terminals) {
    if (terminal.normal.x < -0.5) lines.push(terminal.lip.x - reach);
    else if (terminal.normal.x > 0.5) lines.push(terminal.lip.x + reach);
  }
  if (lines.length) lines.push(lines.reduce((total, value) => total + value, 0) / lines.length);
  const earliest = exit + turnSetback;
  // A trunk can sit between two terminal rows, with their spigots facing it
  // from either side. The physical checks reject obstructed rows afterwards.
  const rows = [...new Set(lines.map((x) => roundUp(Math.max(x, earliest))))].slice(0, 4);
  for (const row of rows) {
    for (const sign of [1, -1] as const) {
      if (!terminals.some((terminal) => Math.sign(terminal.lip.y) === sign)) continue;
      push('trunk-l', buildTrunkRun(ctx, { vertices: [{ x: 0, y: 0 }, { x: row, y: 0 }, { x: row, y: sign * far }], startClearMm: exit, terminals }, height, null, ctx.baseScene, 'end-cap', newBuild()));
    }
    // Split both ways at the row, a trunk each side: a smooth Y off the main at the largest r/W that serves the row,
    // each tried as built. (A smooth Y's outlets sit further out than a tee's: past the nearest terminals, a take-off
    // has to jog back to its terminal, or a trunk runs on into a wall.) A bullhead tee, its outlets at the main's
    // sides, only where it is cleaner than every smooth Y, and said.
    const left = terminals.filter((terminal) => terminal.lip.y >= 0);
    const right = terminals.filter((terminal) => terminal.lip.y < 0);
    if (!left.length || !right.length) continue;
    // A split divides the flow: its main is at least as wide as both outlets together.
    const sideWidth = (group: TerminalCtx[]) => sizeRectangular(group.reduce((total, terminal) => total + terminal.airflowM3h, 0), height,
      sizingLimits(settings, ctx.service, 'trunk'), { stepMm: ductRectStepMm(settings), minWidthMm: height, maxHeightMm: height }).widthMm;
    const mainWidth = sideWidth(left) + sideWidth(right);
    let best: { candidate: Candidate; errors: number } | null = null;
    for (const { style, split } of SPLIT_ROW_VARIANTS) {
      // The outlets sit ahead of the main's end: pull the main back so the outlet trunks run on the row.
      const trial = buildTrunkRun(ctx, { vertices: [{ x: 0, y: 0 }, { x: row, y: 0 }], startClearMm: exit, terminals }, height, null, ctx.baseScene, style, newBuild(), mainWidth, split);
      const trialOrigin = trial ? splitOrigin(trial.run, settings, { side: 1, style, vcd: false }, { widthMm: sideWidth(left), heightMm: height }) : null;
      const mainRow = trialOrigin && trialOrigin.kind === 'split' ? roundUp(row - (toLocal(ctx.frame, trialOrigin.point).x - row)) : row;
      // The split is the first fitting: it needs only the fan outlet straight before it.
      if (mainRow < exit) continue;
      const build = newBuild();
      const main = buildTrunkRun(ctx, { vertices: [{ x: 0, y: 0 }, { x: mainRow, y: 0 }], startClearMm: exit, terminals }, height, null, ctx.baseScene, style, build, mainWidth, split);
      if (!main) continue;
      const runs: HvacElement[] = [main.run];
      const terminalRuns = new Map<string, string>();
      const sections = [...main.sections];
      let hits = main.hits;
      let scene = [...ctx.baseScene, main.run];
      let ok = true;
      for (const [side, group] of [[1, left], [-1, right]] as const) {
        // No damper at the outlets: every take-off has its own, which is where the balancing is done.
        const origin = splitOrigin(main.run, settings, { side, style, vcd: false }, { widthMm: sideWidth(group), heightMm: height });
        if (!origin || origin.kind !== 'split') { ok = false; break; }
        const start = toLocal(ctx.frame, origin.point);
        const direction = cardinal(dirToLocal(ctx.frame, origin.direction));
        const built = buildTrunkRun(ctx, {
          vertices: [start, { x: start.x + direction.x * far, y: start.y + direction.y * far }], startClearMm: 150, terminals: [...group],
        }, height, origin, scene, 'end-cap', build);
        if (!built) { ok = false; break; }
        runs.push(built.run, ...built.branches);
        built.terminalRuns.forEach((value, key) => terminalRuns.set(key, value));
        sections.push(...built.sections);
        hits += built.hits;
        scene = [...scene, built.run];
      }
      if (!ok) continue;
      if (style === 'bullhead') build.notes.push(BULLHEAD_WHERE_NO_Y(ctx));
      const candidate: Candidate = { layout: 'trunk-split', runs, terminalRuns, notes: build.notes, obstacleHits: hits, trunkSections: sections, ...candidateTerminalSides(ctx, build) };
      // (Ties go to the earlier: the larger smooth Y, the tee never.)
      const { errors } = score(ctx, candidate);
      if (!best || errors < best.errors) best = { candidate, errors };
      if (errors === 0) break;
    }
    if (best) out.push(best.candidate);
  }
  return out;
}

/** A row's splits in the order tried: smooth Ys, SMACNA RE1's r/W first, tighter where the row leaves less room; a bullhead tee last. */
const SPLIT_ROW_VARIANTS: ReadonlyArray<{ style: DuctSplitStyle; split: { throatRatio?: number } }> = [
  ...[1, 0.5, 0.25].map((throatRatio) => ({ style: 'y' as const, split: { throatRatio } })),
  { style: 'bullhead', split: {} },
];

/** Shortest straight off the collar before a fitting when space is tight: connector + collar transition (mm, practice). */
const SHORT_FAN_OUTLET_MM = 600;
/** Run over the terminals, a packaged unit's ducts keep this clear of their plenums' tops, insulation apart (mm). */
const PACKAGED_OVER_PLENUM_MM = 25;

/** The insulation a service's ducts get by default (mm; none on bare galvanised): as its runs are laid (contextInsulationMm). */
function serviceInsulationMm(settings: DuctDesignSettings, service: DuctService): number {
  return ductInsulationThicknessMm({ construction: settings.defaultConstruction, insulationThicknessMm: 0, service }, settings);
}

/** A candidate's layout and the paths of its runs (not their ids): two builds that draw the same ducts match. */
function candidateGeometryKey(candidate: Candidate): string {
  return `${candidate.layout}|${candidate.runs.map((run) => JSON.stringify(readDuctRunSpec(run)?.path ?? [])).join(';')}`;
}

/**
 * Trunk layouts with the full fan-outlet straight, and — where the terminals
 * are close to the unit — with a shortened one, which costs a little fan
 * pressure (system effect) and is noted.
 */
function trunkCandidates(ctx: ServiceCtx): Candidate[] {
  const full = exitLengthMm(ctx.port);
  const out = trunkCandidatesAt(ctx, full);
  if (full > SHORT_FAN_OUTLET_MM) {
    for (const candidate of trunkCandidatesAt(ctx, SHORT_FAN_OUTLET_MM)) {
      candidate.penalty = (candidate.penalty ?? 0) + 3;
      candidate.notes.push({
        code: 'DU_AUTO_FAN_OUTLET', severity: 'info', service: ctx.service,
        message: `The straight off the fan is shortened to ${SHORT_FAN_OUTLET_MM} mm (about 2.5 duct diameters, ${full} mm, is recommended): expect a little system-effect loss at the fan.`,
      });
      out.push(candidate);
    }
  }
  return out;
}

/** A second, bounded set of seeds with symmetric spigots facing a shared cross-trunk. */
function facingTrunkCandidates(ctx: ServiceCtx): Candidate[] {
  if (!ctx.settings.autoChooseSpigotSide || ctx.terminals.length < 2) return [];
  const centres = ctx.terminals.map((terminal) => {
    const x = terminal.element.position.x + terminal.element.width / 2;
    const y = terminal.element.position.y + terminal.element.depth / 2;
    return toLocal(ctx.frame, { x, y }).x;
  });
  const row = (Math.min(...centres) + Math.max(...centres)) / 2;
  const terminals = ctx.terminals.map((terminal, index) => {
    const direction = centres[index]! < row ? 1 : -1;
    const side = terminal.variants?.find((variant) => variant.normal.x === direction);
    return side ? { ...side, variants: terminal.variants } : terminal;
  });
  const terminalUpdates = terminals.filter((terminal) => terminal.turnedTo !== undefined).map((terminal) => terminal.element);
  if (!terminalUpdates.length) return [];
  const alternate = { ...ctx, terminals, baseScene: withReplaced(ctx.baseScene, terminalUpdates) };
  return trunkCandidates(alternate);
}

// ---- Scoring ----

interface Scored {
  candidate: Candidate;
  plans: DuctFabricationPlan[];
  pressure: ServicePressure;
  errors: number;
  warnings: number;
  cost: number;
  issues: AutoDuctIssue[];
}

function score(ctx: ServiceCtx, candidate: Candidate): Scored {
  const { plans, issues, errors, warnings, pressure } = verifyRuns(ctx, candidate.runs, candidate.notes, candidate.terminalUpdates);
  let sheet = 0;
  let fittings = 0;
  let flex = 0;
  for (const plan of plans) {
    for (const piece of plan.pieces) {
      if (piece.kind === 'flex') { flex += piece.lengthMm / 1000; continue; }
      sheet += piece.sheetAreaM2;
      if (piece.kind === 'elbow' || piece.kind === 'transition' || piece.kind === 'takeoff' || piece.kind === 'offset' || piece.kind === 'split') fittings += 1;
    }
  }
  if (candidate.obstacleHits) {
    issues.push({ code: 'DU_CLASH', severity: 'error', service: ctx.service, message: `The trunk crosses ${candidate.obstacleHits} piece${candidate.obstacleHits === 1 ? '' : 's'} of equipment at duct level.` });
  }
  // A pascal at the index terminal is worth about 50 mm of duct: the fan pays for it all the time.
  const cost = sheet + 0.6 * fittings + 0.8 * flex + 0.05 * pressure.indexPa + 100 * (errors + candidate.obstacleHits) + 2 * warnings + (candidate.penalty ?? 0);
  return { candidate, plans, pressure, errors: errors + candidate.obstacleHits, warnings, cost, issues };
}

// ---- Entry point ----

/** How the ids of the runs a design makes begin (a run with another was drawn or cut by hand). */
export const AUTO_DUCT_ID_PREFIX = 'duct-auto-';

/** A run and every branch hanging off it (what replacing the run removes). */
export function removalTree(runId: string, scene: readonly HvacElement[]): string[] {
  const out = [runId];
  for (const branch of ductBranchesOf(runId, scene)) out.push(...removalTree(branch.element.id, scene));
  return out;
}

/** Tests and the debug handle: sees each service's context as it is built. */
let contextInspector: ((ctx: ServiceCtx) => void) | null = null;
export function inspectAutoDuctContexts(inspector: ((ctx: ServiceCtx) => void) | null): void {
  contextInspector = inspector;
}

/** Tests: sees each router call (its graph and what it returned). */
let routingInspector: ((entry: { ctx: ServiceCtx; shape: string; factor: number; graph: ReturnType<typeof buildRoutingGraph>; solution: ReturnType<typeof routeTrees>; ms: number }) => void) | null = null;
export function inspectAutoDuctRouting(inspector: typeof routingInspector): void {
  routingInspector = inspector;
}

/** Tests: sees every verified option of each service (router trees, seeds, the reference) before the shortlist. */
type OptionsInspector = (ctx: ServiceCtx, options: readonly ServiceOption[], failures: readonly TreeFailure[]) => void;
let optionsInspector: OptionsInspector | null = null;
export function inspectAutoDuctOptions(inspector: OptionsInspector | null): void {
  optionsInspector = inspector;
}

/** Extra fan pressure of a shortened fan-outlet straight (system effect; practice ≈ half the outlet velocity pressure). */
function fanOutletSystemEffectPa(port: DuctAirPort, airflowM3h: number): number {
  return 0.5 * velocityPressurePa(velocityMs({ widthMm: port.widthMm, heightMm: port.heightMm }, airflowM3h));
}

interface ServiceWork {
  ctx: ServiceCtx;
  base: AutoDuctServiceResult;
  options: ServiceOption[];
  terminals: TerminalCtx[];
}

/** Per terminal: its airflow, neck, the branch size the chosen design gave it and its run. */
function terminalReports(work: ServiceWork, option: ServiceOption): AutoDuctTerminalReport[] {
  const plans = new Map(option.plans.map((plan) => [plan.elementId, plan]));
  return work.terminals.map((terminal) => {
    const runId = option.terminalRuns.get(terminal.element.id) ?? null;
    const first = runId ? plans.get(runId)?.spec.legs[0] : undefined;
    return {
      terminalId: terminal.element.id, label: terminal.element.label || terminal.spec.kind, airflowM3h: Math.round(terminal.airflowM3h),
      fixed: terminal.fixed, neckMm: terminal.neck, neckVelocityMs: Math.round(neckVelocityMs(terminal.spec, terminal.airflowM3h) * 100) / 100,
      branchDiameterMm: first ? Math.round(first.diameterMm ?? first.widthMm) : terminal.branch, runId,
    };
  });
}

function serviceResultFor(work: ServiceWork, option: ServiceOption): AutoDuctServiceResult {
  return {
    ...work.base,
    layout: layoutKindOf(option.label),
    label: option.label,
    shape: option.shape,
    runs: option.runs,
    plans: option.plans,
    pressure: option.pressure,
    trunkSections: option.trunkSections,
    cost: option.cost,
    issues: [...work.base.issues, ...spigotNotes(work, option), ...option.issues],
    terminalUpdates: option.terminalUpdates,
    terminals: terminalReports(work, option),
    sizingReport: option.sizingReport ?? null,
    candidates: work.options.map((candidate) => ({
      layout: layoutKindOf(candidate.label), label: candidate.label, cost: Math.round(candidate.cost.total),
      espPa: Math.round(candidate.espPa * 10) / 10, errors: candidate.errors, warnings: candidate.warnings,
    })),
  };
}

/** One line per terminal whose spigot the option turns: which one, and from which side to which. */
function spigotNotes(work: ServiceWork, option: ServiceOption): AutoDuctIssue[] {
  return option.terminalUpdates.flatMap((element) => {
    const before = work.terminals.find((terminal) => terminal.element.id === element.id);
    const after = readDuctTerminalSpec(element);
    if (!before || !after) return [];
    return [{
      code: 'DU_AUTO_SPIGOT', severity: 'info' as const, service: work.ctx.service,
      message: `Spigot turned: ${element.label || before.spec.kind} ${before.spec.spigotSide} → ${after.spigotSide} (its duct reaches it that way).`,
    }];
  });
}

function layoutKindOf(label: string): AutoDuctLayoutKind {
  const found = (Object.entries(AUTO_DUCT_LAYOUT_LABELS) as Array<[AutoDuctLayoutKind, string]>).find(([, text]) => label.startsWith(text));
  return found ? found[0] : 'tree';
}

/**
 * A zoned design whose main turns along a long row of terminals across its end reaches them back past the unit by
 * design (the main runs round the room's walls): doubling back on a main for a terminal on a leg is no fault, and is
 * not counted. A zone's own doubling back is, as is a terminal's off a main that runs straight.
 */
export function withDesignedTurns(option: ServiceOption): ServiceOption {
  if (!option.errors || !option.runKeys || !isZonedDesign(option.design)) return option;
  const designed = new Set(option.issues.filter((issue) => issue.code === 'DU_AUTO_DOUBLE_BACK' && issue.severity === 'error'
    && designedDoublingBack(option.design, option.runKeys!.get(issue.runId ?? ''), DOUBLE_BACK_TERMINAL.get(issue))));
  if (!designed.size) return option;
  return { ...option, errors: option.errors - designed.size, issues: option.issues.filter((issue) => !designed.has(issue)) };
}

/**
 * A large service's zoned options when none is clean (more outlets than the tree router takes): those whose only
 * errors are terminals reached by doubling back or fed from behind or past their inlet keep them as warnings. Its
 * zones' own loops have tried every inlet side and route the router has; what is left is buildable (the fitter turns
 * the plenum's spigot on site, or the runout comes round the box), and said so. A clash, or any other error, keeps
 * the design from being proposed.
 */
export function withZonedTolerances(options: ServiceOption[]): ServiceOption[] {
  if (!options.length || options.some((option) => option.errors === 0)) return options;
  const tolerated = (issue: AutoDuctIssue) => issue.severity === 'error' && (issue.code === 'DU_AUTO_DOUBLE_BACK' || issue.code === 'DU_TERMINAL_APPROACH');
  return options.map((option) => {
    if (!isZonedDesign(option.design)) return option;
    const count = option.issues.filter(tolerated).length;
    if (!count || count < option.errors) return option;
    return {
      ...option, errors: option.errors - count, warnings: option.warnings + count,
      issues: option.issues.map((issue) => (tolerated(issue)
        ? { ...issue, severity: 'warning' as const, message: `${issue.message} (Kept: no zone of this large system reaches it otherwise.)` } : issue)),
    };
  });
}

/** The options worth combining: clean ones (else the least bad), non-dominated on first cost and pressure, best life-cycle first. */
/**
 * A service's options when none is clean: those whose only errors are terminals reached by doubling back keep them
 * as warnings (nothing that fits reaches those terminals straight), so the design is offered, saying so. Where any
 * option is clean, doubling back stays an error, and the clean ones are what is offered. One with a bullhead tee
 * (DU_AUTO_BULLHEAD, where no smooth Y fits) is offered so only where none without a tee is.
 */
export function withUnavoidableDoublingBack(options: ServiceOption[]): ServiceOption[] {
  if (!options.length || options.some((option) => option.errors === 0)) return options;
  const doublesOf = (option: ServiceOption) => option.issues.filter((issue) => issue.code === 'DU_AUTO_DOUBLE_BACK' && issue.severity === 'error').length;
  const onlyDoublesBack = (option: ServiceOption) => option.errors > 0 && doublesOf(option) >= option.errors;
  const hasTee = (option: ServiceOption) => option.issues.some((issue) => issue.code === 'DU_AUTO_BULLHEAD');
  const oneWithoutTees = options.some((option) => onlyDoublesBack(option) && !hasTee(option));
  return options.map((option) => {
    const doubles = doublesOf(option);
    if (!onlyDoublesBack(option) || (oneWithoutTees && hasTee(option))) return option;
    return {
      ...option, errors: option.errors - doubles, warnings: option.warnings + doubles,
      issues: option.issues.map((issue) => (issue.code === 'DU_AUTO_DOUBLE_BACK' && issue.severity === 'error'
        ? { ...issue, severity: 'warning' as const, message: `${issue.message} No layout that fits reaches it straight.` } : issue)),
    };
  });
}

/**
 * Why a service has no layout, never bare: the most actionable cause the trees found; for a service the tree router does
 * not search (more terminals than it takes), why each zoned layout found nothing; and where a duct is in the way at this
 * level, why no crossover fits past it.
 */
export function noLayoutMessage(shape: AutoDuctShape, reason: string | null | undefined, zonedReasons: readonly string[], crossingWhy: string | null): string {
  if (shape === 'round' && !reason && !zonedReasons.length) {
    return 'No buildable round layout for these terminals: the square-to-round off the collar and the round-main taps need more straight than the room gives. Try Optimal or Rectangular.';
  }
  const crossing = crossingWhy ? `${crossingWhy.charAt(0).toUpperCase()}${crossingWhy.slice(1)}.` : '';
  if (!reason && zonedReasons.length) {
    // ("No buildable layout for these terminals. One main along the collar's axis: SAD-15 lies under its main, ...")
    return ['No buildable layout for these terminals.', ...zonedReasons.map((entry) => `${entry}.`), crossing].filter(Boolean).join(' ');
  }
  return `No buildable layout for these terminals${reason ? `: ${reason}` : ''}${crossingWhy ? `; ${crossingWhy}` : ''}.`;
}

/** Whether the design a result shows reaches a terminal by doubling back. */
function doublesBack(result: AutoDuctResult): boolean {
  return (result.designs[result.selected]?.services ?? result.services ?? []).some((service) => (service.issues ?? []).some((issue) => issue.code === 'DU_AUTO_DOUBLE_BACK'));
}

function shortlist(options: readonly ServiceOption[], pricePerPa: number, limit: number): ServiceOption[] {
  const fewest = Math.min(...options.map((option) => option.errors));
  const pool = options.filter((option) => option.errors === fewest);
  const front = pool.filter((option) => !pool.some((other) => other !== option
    && other.cost.total <= option.cost.total + 1e-6 && other.espPa <= option.espPa + 1e-6
    && (other.cost.total < option.cost.total - 1e-6 || other.espPa < option.espPa - 1e-6)));
  const unique = front.filter((option, index) => front.findIndex((other) => Math.abs(other.cost.total - option.cost.total) < 0.5 && Math.abs(other.espPa - option.espPa) < 0.05) === index);
  const best = unique.sort((a, b) => (a.cost.total + pricePerPa * a.espPa) - (b.cost.total + pricePerPa * b.espPa)).slice(0, limit);
  // The equal-friction reference always comes along (the card shows what the optimiser saves against it).
  const reference = options.find((option) => option.source === 'v1');
  return reference && !best.includes(reference) && limit > 1 ? [...best, reference] : best;
}

function addCosts(parts: readonly DuctCostBreakdown[]): DuctCostBreakdown {
  const out: DuctCostBreakdown = { ...EMPTY_COST };
  for (const part of parts) for (const key of Object.keys(out) as Array<keyof DuctCostBreakdown>) out[key] += part[key];
  return out;
}

/** The result showing design `index`: its services, runs, pressure and the issues that go with them. */
export function selectAutoDuctDesign(result: AutoDuctResult, index: number): AutoDuctResult {
  const design = result.designs[index];
  if (!design) return result;
  const issues = [...result.baseIssues];
  if (result.maxEspPa !== null && design.requiredEspPa > result.maxEspPa) {
    issues.push({
      code: 'DU_AUTO_ESP', severity: 'warning',
      message: `The ducts need about ${Math.round(design.requiredEspPa)} Pa of external static pressure; ${result.unitLabel} gives at most ${result.maxEspPa} Pa. Enlarge the ducts or shorten the index run.`,
    });
  }
  // Where the design winds round to reach a terminal: said, naming it.
  const labels = new Map(design.services.flatMap((service) => service.terminals.map((terminal) => [terminal.terminalId, terminal.label] as const)));
  issues.push(...windingIssues(design.runs, labels));
  return {
    ...result,
    selected: index,
    services: [...design.services, ...result.staticServices],
    runs: design.runs,
    terminalUpdates: design.terminalUpdates,
    requiredEspPa: design.requiredEspPa,
    issues,
  };
}

/** The trunk's sections first to last (one entry per change), from a constant-friction report. */
function trunkSectionsOf(report: DuctSystemSizingReport): AutoDuctServiceResult['trunkSections'] {
  const out: AutoDuctServiceResult['trunkSections'] = [];
  for (const section of report.sections) {
    if (section.runId !== report.rootRunId) continue;
    const last = out[out.length - 1];
    if (last && last.widthMm === section.section.widthMm && last.heightMm === section.section.heightMm && last.diameterMm === section.section.diameterMm) continue;
    out.push({ ...section.section, airflowM3h: section.airflowM3h });
  }
  return out;
}

/** At most this many trunk heights priced for one option (the step grid up to the void, nearest its own first). */
const TRUNK_HEIGHTS_PRICED = 8;
/** The cheapest options (by their own first cost) whose trunk height is priced. */
const TRUNK_HEIGHT_OPTIONS = 3;
/** How much more a trunk may cost for leaving what crosses it its room. */
const CROSSING_ROOM_PREMIUM = 1.1;

/**
 * The width a run's first section needs for the transition off its collar to keep within the SMACNA limits in the
 * length the leg gives it, when it is over them now (the route was laid for the section it had before constant
 * friction narrowed it); null when it is within, or widening does not help.
 */
function firstSectionWidthToFit(plan: DuctFabricationPlan | undefined, settings: DuctDesignSettings): number | null {
  if (!plan?.issues.some((issue) => issue.code === 'DU_TRANSITION_ANGLE' && issue.legIndex === 0)) return null;
  const piece = plan.pieces.find((candidate) => candidate.kind === 'transition');
  if (!piece || piece.legIndex !== 0 || !(piece.endWidthMm < piece.widthMm)) return null;
  const lengthMm = piece.stationEndMm - piece.stationStartMm;
  const to = (widthMm: number): DuctLeg => (isRoundLeg({ widthMm: piece.endWidthMm, heightMm: piece.endHeightMm, ...(piece.endDiameterMm ? { diameterMm: piece.endDiameterMm } : {}) })
    ? roundLeg(widthMm) : { widthMm, heightMm: piece.endHeightMm });
  const collar: DuctLeg = { widthMm: piece.widthMm, heightMm: piece.heightMm };
  const step = ductRectStepMm(settings);
  const flowAlongPath = plan.spec.service === 'supply';
  for (let width = piece.endWidthMm + step; width < piece.widthMm; width += step) {
    if (transitionMinLengthMm(collar, to(width), settings, flowAlongPath) <= lengthMm + 0.5) return width;
  }
  return null;
}

/**
 * A verified option sized again by constant friction at `basis` (the route
 * kept), verified again exactly as the optimiser's own: plans, clashes, walls,
 * pressure, price. With `trunkHeights`, the trunk is also sized at each of
 * those heights (one height through it, the width reducing) and the cheapest
 * kept: fewer errors first, then the lower first cost, a tie to fewer pieces.
 * A height whose sizes come out as those of one already priced (the take-offs
 * raising a low trunk to the same sections) is not verified again. A size whose
 * collar transition does not fit its leg is tried wider (firstSectionWidthToFit).
 * A trunk that leaves the void's crossing room over it beats one that does not,
 * at up to a tenth more cost: pipes and drains then pass over it.
 */
function constantFrictionOption(
  ctx: ServiceCtx, option: ServiceOption, basis: DuctSystemSizing, terminalAirflows: AutoDuctRequest['terminalAirflows'], trunkHeights = false,
): ServiceOption {
  const root = option.runs.find((run) => readDuctRunSpec(run)?.start.kind === 'unit-port');
  if (!root) return option;
  const scene = [...withReplaced(ctx.baseScene, option.terminalUpdates), ...option.runs];
  // (`held`: the rate may narrow a section, never widen it past what was laid out; see below.)
  const size = (trunkHeightMm?: number, firstSectionMinWidthMm?: number, held = false) => sizeDuctSystem(scene, root.id, {
    basis, ...(terminalAirflows ? { terminalAirflows } : {}), verify: false, ...(trunkHeightMm !== undefined ? { trunkHeightMm } : {}),
    ...(firstSectionMinWidthMm !== undefined ? { firstSectionMinWidthMm } : {}), ...(held ? { noWiderThanDrawn: true } : {}),
  }, ctx.settings);
  const sizesOf = (sized: ReturnType<typeof size>) => sized.report.sections.map((section) => `${section.runId}:${section.fromMm}:${legLabel(section.section)}`).join('|');
  const verify = (sized: ReturnType<typeof size>) => {
    const byId = new Map(sized.runs.map((run) => [run.id, run]));
    const runs = option.runs.map((run) => byId.get(run.id) ?? run);
    // The design's own notes stay; the sizing's go with them (the planner's are found again).
    const notes = [...option.issues.filter((issue) => !issue.runId), ...sized.report.issues.filter((issue) => issue.code.startsWith('DU_SIZE_'))];
    const verified = verifyRuns(ctx, runs, notes, option.terminalUpdates);
    const cost = priceDuctPlans(verified.plans, ctx.settings, verified.hangers, verified.straps, verified.filterPanels);
    cost.total += option.design?.penalty ?? 0;
    return { sized, runs, verified, cost, pieces: verified.plans.reduce((sum, plan) => sum + plan.pieces.length, 0) };
  };
  const verifyFitted = (sized: ReturnType<typeof size>, trunkHeightMm?: number, held = false) => {
    const trial = verify(sized);
    const width = firstSectionWidthToFit(trial.verified.plans.find((plan) => plan.elementId === root.id), ctx.settings);
    if (width === null) return trial;
    const wider = verify(size(trunkHeightMm, width, held));
    return wider.verified.errors < trial.verified.errors ? wider : trial;
  };
  let chosen = verifyFitted(size());
  // A zoned design was laid out for its own sizes, its zones' take-offs, elbows and clearances placed for them: where the
  // rate's sizes break that, its sizes held to what was laid out (narrowed, never widened) are kept instead, if they
  // have fewer errors. (The user's room of 19 November, its slab raised: 300 x 300 branches and a wider main where
  // narrower were laid out broke the elbows on branches' first straights and a take-off between two fittings, so
  // nothing was laid; held always, the user's second room of 18 November lost its design.)
  let held = false;
  if (isZonedDesign(option.design) && chosen.verified.errors > 0) {
    const trial = verifyFitted(size(undefined, undefined, true), undefined, true);
    if (trial.verified.errors < chosen.verified.errors) {
      chosen = trial;
      held = true;
    }
  }
  if (trunkHeights) {
    // The economical trunk height: the standard heights that fit the void, each priced (sheet, fabrication,
    // insulation, reducers and fittings); the cheapest is kept.
    const rect = chosen.sized.report.sections.filter((section) => section.runId === root.id && section.part === 'trunk' && !isRoundLeg(section.section));
    if (rect.length) {
      const step = ductRectStepMm(ctx.settings);
      const own = rect[0]!.section.heightMm;
      const tallest = Math.min(MAX_RECT_HEIGHT_MM, ctx.maxHeightMm);
      const heights: number[] = [];
      for (let k = Math.ceil(100 / step - 1e-9); onStep(k, step) <= tallest + 1e-6; k += 1) {
        const h = onStep(k, step);
        if (Math.abs(h - own) > 0.5) heights.push(h);
      }
      heights.sort((a, b) => Math.abs(a - own) - Math.abs(b - own) || a - b);
      const priced = new Set([sizesOf(chosen.sized)]);
      for (const height of heights) {
        if (priced.size > TRUNK_HEIGHTS_PRICED) break;
        const sized = size(height, undefined, held);
        const sizes = sizesOf(sized);
        if (priced.has(sizes)) continue;
        priced.add(sizes);
        const trial = verifyFitted(sized, height, held);
        const leavesRoom = (entry: typeof chosen) => (entry.sized.report.sections.find((section) => section.runId === root.id && section.part === 'trunk' && !isRoundLeg(section.section))?.section.heightMm ?? 0)
          <= ctx.maxHeightMm - ctx.settings.autoCrossingRoomMm + 0.5;
        const roomy = leavesRoom(trial);
        const better = trial.verified.errors !== chosen.verified.errors ? trial.verified.errors < chosen.verified.errors
          : roomy !== leavesRoom(chosen) ? (roomy ? trial.cost.total <= chosen.cost.total * CROSSING_ROOM_PREMIUM : trial.cost.total * CROSSING_ROOM_PREMIUM < chosen.cost.total)
            : Math.abs(trial.cost.total - chosen.cost.total) > 1e-6 ? trial.cost.total < chosen.cost.total : trial.pieces < chosen.pieces;
        if (better) chosen = trial;
      }
    }
  }
  const { sized, runs, verified, cost } = chosen;
  const report: DuctSystemSizingReport = {
    ...sized.report,
    pressure: verified.pressure,
    terminals: sized.report.terminals.map((terminal) => ({ ...terminal, throttlePa: Math.round(verified.pressure.throttlePa[terminal.terminalId] ?? 0) })),
    issues: verified.issues, errors: verified.errors, warnings: verified.warnings,
  };
  return {
    ...option,
    key: `${option.key}|cf`,
    label: `${option.label.replace(/ \(equal friction\)$/, '')} · constant friction`,
    runs, plans: verified.plans, pressure: verified.pressure, espPa: verified.pressure.indexPa, cost,
    errors: verified.errors, warnings: verified.warnings, issues: verified.issues, trunkSections: trunkSectionsOf(report), sizingReport: report,
  };
}

/** Whether a run's leg `legIndex` keeps clear of the equipment, walls and ducts round it (its half and its clearance, insulated or bare). */
function clearLeg(ctx: ServiceCtx, spec: DuctRunSpec, legIndex: number): boolean {
  const a = toLocal(ctx.frame, spec.path[legIndex]!);
  const b = toLocal(ctx.frame, spec.path[legIndex + 1]!);
  const leg = spec.legs[legIndex]!;
  const insulationMm = ductInsulationThicknessMm(spec, ctx.settings);
  const half = (leg.diameterMm ?? leg.widthMm) / 2 + clearanceSkinMm(insulationMm) + ROUTE_CLEARANCE_MM;
  const bottom = spec.path[legIndex]!.z - insulationMm;
  const top = spec.path[legIndex]!.z + (leg.diameterMm ?? leg.heightMm) + insulationMm;
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  for (let t = 0; t <= length + 1e-6; t += Math.min(25, Math.max(length, 1))) {
    const q = { x: a.x + ((b.x - a.x) * t) / Math.max(length, 1e-9), y: a.y + ((b.y - a.y) * t) / Math.max(length, 1e-9) };
    for (const box of ctx.obstacles) {
      if (box.zMax <= bottom || box.zMin >= top) continue;
      if (Math.hypot(Math.max(box.minX - q.x, 0, q.x - box.maxX), Math.max(box.minY - q.y, 0, q.y - box.maxY)) < half) return false;
    }
  }
  return true;
}

/**
 * An option with its runs' sideways steps made at an angle (45°, else 60° or 30°: ductAngledOffsets), each kept
 * where its run's own plan stays as clean and the angled leg keeps clear of what is round it; then sized again
 * (constant friction, where the system is sized so) and verified as a whole. As it was where nothing is made, or
 * where the whole has more errors.
 */
function angledOffsetOption(
  ctx: ServiceCtx, option: ServiceOption, basis: DuctSystemSizing | undefined, terminalAirflows: AutoDuctRequest['terminalAirflows'], besideTakeOffs = false,
): ServiceOption {
  if (!ctx.settings.autoAngledOffsets || option.source === 'v1') return option;
  const specs = new Map(option.runs.map((run) => [run.id, readDuctRunSpec(run)]));
  // The take-offs on each run: they stay where they are in the room (one on the leg after a step has its station
  // moved back with the leg's start; one on a step's own leg keeps it square: ductAngledOffsets.ts).
  const tapsOf = new Map<string, Array<OffsetTap & { childId: string }>>();
  for (const [id, spec] of specs) {
    if (spec?.start.kind !== 'tap') continue;
    const first = spec.legs[0]!;
    tapsOf.set(spec.start.parentRunId, [...(tapsOf.get(spec.start.parentRunId) ?? []),
      { legIndex: spec.start.legIndex, stationMm: spec.start.stationMm, halfMm: (first.diameterMm ?? first.widthMm) / 2, childId: id }]);
  }
  const byId = new Map(option.runs.map((run) => [run.id, run]));
  const scene = [...withReplaced(ctx.baseScene, option.terminalUpdates), ...option.runs];
  const building = { walls: ctx.walls ?? [], rooms: ctx.rooms ?? [] };
  const errorsIn = (id: string, spec: DuctRunSpec, within: HvacElement[]) => planDuctRunSpec(id, spec, { settings: ctx.settings, scene: within, building })
    .issues.filter((issue) => issue.severity === 'error').length;
  const errorsBefore = new Map<string, number>();
  const errorsOf = (id: string) => {
    if (!errorsBefore.has(id)) errorsBefore.set(id, errorsIn(id, specs.get(id)!, scene));
    return errorsBefore.get(id)!;
  };
  // A take-off's run with its station moved by `byMm` (from the run as it is, a step of its own made or not).
  const shiftedChild = (child: HvacElement, byMm: number) => {
    const spec = readDuctRunSpec(child)!;
    return byMm ? ductRunElementWithSpec(child, { ...spec, start: { ...(spec.start as DuctTapStart), stationMm: (spec.start as DuctTapStart).stationMm + byMm } }) : child;
  };
  let made = 0;
  const stepped = new Map<string, DuctRunSpec>();
  const shifts = new Map<string, number>();
  for (const run of option.runs) {
    const spec = specs.get(run.id);
    if (!spec || spec.locked) continue;
    const before = errorsOf(run.id);
    const taps = tapsOf.get(run.id) ?? [];
    // (While options are compared, a step beside a take-off stays square, as it always has: the options' order is
    // what it was. The design chosen has them made too: withTidiedBest.)
    if (!besideTakeOffs && taps.length) {
      const result = withAngledOffsets(spec, (candidate) => clearLeg(ctx, candidate.spec, candidate.legIndex) && errorsIn(run.id, candidate.spec, scene) <= before,
        { avoidLegs: new Set(taps.map((tap) => tap.legIndex)) });
      if (result.made.length) {
        made += result.made.length;
        stepped.set(run.id, result.spec);
      }
      continue;
    }
    let kept = new Map<string, number>();
    const result = withAngledOffsets(spec, (candidate) => {
      if (!clearLeg(ctx, candidate.spec, candidate.legIndex)) return false;
      // Judged with its take-offs moved where they stay (the leg after the step starts later now).
      const trial = new Map(kept);
      for (const tap of taps) if (tap.legIndex === candidate.legIndex + 1) trial.set(tap.childId, (trial.get(tap.childId) ?? 0) + candidate.shiftMm);
      const children = [...trial].map(([id, byMm]) => shiftedChild(byId.get(id)!, byMm));
      const within = withReplaced(scene, [ductRunElementWithSpec(run, candidate.spec), ...children]);
      if (errorsIn(run.id, candidate.spec, within) > before) return false;
      if (children.some((child) => errorsIn(child.id, readDuctRunSpec(child)!, within) > errorsOf(child.id))) return false;
      kept = trial;
      return true;
    }, { taps, tapClearMm: ctx.settings.tapWindowMarginMm + ctx.settings.elbowNeckMm });
    if (!result.made.length) continue;
    made += result.made.length;
    stepped.set(run.id, result.spec);
    for (const [id, byMm] of kept) shifts.set(id, (shifts.get(id) ?? 0) + byMm);
  }
  if (!made) return option;
  const runs = option.runs.map((run) => {
    const spec = stepped.get(run.id);
    const own = spec ? ductRunElementWithSpec(run, spec) : run;
    return shiftedChild(own, shifts.get(run.id) ?? 0);
  });
  const varied: ServiceOption = { ...option, runs };
  let next: ServiceOption;
  if (basis) {
    next = { ...constantFrictionOption(ctx, varied, basis, terminalAirflows), label: option.label };
  } else {
    const verified = verifyRuns(ctx, runs, option.issues.filter((issue) => !issue.runId), option.terminalUpdates);
    const cost = priceDuctPlans(verified.plans, ctx.settings, verified.hangers, verified.straps, verified.filterPanels);
    cost.total += option.design?.penalty ?? 0;
    next = { ...varied, plans: verified.plans, pressure: verified.pressure, espPa: verified.pressure.indexPa, cost, errors: verified.errors, warnings: verified.warnings, issues: verified.issues };
  }
  // (Verified again: a turning main's doubling back by design not counted, as it was not in the option it replaces.)
  next = withDesignedTurns(next);
  // (Where the option kept a large system's loops as warnings, the re-made one keeps them so too.)
  next = asTolerated(next, option);
  // No error more, and no section held narrower than its rule where the option had none (a design re-sized round its
  // new offsets may hold a main to what its fittings were laid out for: cheaper, and over its friction rate); on the
  // design chosen, no fault more of any kind.
  const offRule = (entry: ServiceOption) => sectionsOffRule(entry.sizingReport, entry.runs).length;
  const noWorse = !besideTakeOffs || faultCount(ctx, next).faults <= faultCount(ctx, option).faults;
  return next.errors <= option.errors && offRule(next) <= offRule(option) && noWorse ? { ...next, key: `${option.key}|offsets` } : option;
}

/** How long the tidy pass may look for a service's design (ms): its own allowance, past the search's budget. */
const TIDY_TIME_MS = 20_000;

/**
 * The options with the best one tidied (optimizer/designTidy.ts): each terminal it reaches badly fed again from the
 * nearest duct, the design sized again and verified, and put in the best one's place where it is no worse.
 */
function withTidiedBest(ctx: ServiceCtx, options: ServiceOption[], basis: DuctSystemSizing | undefined, terminalAirflows: AutoDuctRequest['terminalAirflows'], pricePerPa: number): ServiceOption[] {
  const best = shortlist(options, pricePerPa, 1)[0];
  if (!best || best.source === 'v1') return options;
  const tools: TidyTools = {
    branch: (parent, tap, terminal, scene, build) => {
      // (The take-off's fitting as the layouts give it: a spin-in collar for a round branch off a rectangular duct, a 45°
      // shoe for a rectangular one, a conical tap off a round duct.)
      const parentLeg = readDuctRunSpec(parent)?.legs[tap.legIndex];
      const style = (first: DuctLeg): DuctTapStyle => (parentLeg && isRoundLeg(parentLeg) ? 'round-conical' : isRoundLeg(first) ? 'spin-in' : 'shoe-45');
      return buildBranch(ctx, (first) => tapOrigin(parent, ctx.settings, { ...tap, style: style(first), vcd: true }, first), terminal, scene, build);
    },
    remake: (option, runs, terminalUpdates) => {
      const terminalRuns = new Map(runs.flatMap((run) => {
        const end = readDuctRunSpec(run)?.end;
        return end?.kind === 'terminal' ? [[end.terminalId, run.id] as const] : [];
      }));
      const varied: ServiceOption = { ...option, runs, terminalUpdates, terminalRuns };
      if (basis) return withDesignedTurns({ ...constantFrictionOption(ctx, varied, basis, terminalAirflows, true), label: option.label });
      const verified = verifyRuns(ctx, runs, option.issues.filter((issue) => !issue.runId), terminalUpdates);
      const cost = priceDuctPlans(verified.plans, ctx.settings, verified.hangers, verified.straps, verified.filterPanels);
      cost.total += option.design?.penalty ?? 0;
      return withDesignedTurns({ ...varied, plans: verified.plans, pressure: verified.pressure, espPa: verified.pressure.indexPa, cost, errors: verified.errors, warnings: verified.warnings, issues: verified.issues });
    },
    pricePerPa, deadline: Date.now() + TIDY_TIME_MS,
  };
  const tidied = ctx.settings.autoTidyDesigns ? tidiedOption(ctx, best, tools).option : best;
  // Its sideways steps made at an angle, beside take-offs too (docs/hvac-duct-shape.md, part 4), its new branches' with
  // them: on the design chosen, so what is chosen is what it was.
  const angled = angledOffsetOption(ctx, tidied, basis, terminalAirflows, true);
  return angled === best ? options : options.map((option) => (option === best ? angled : option));
}

/** The frontier's picks among designs: the fewest errors, within the fan if any are, then by each measure. */
export function pickAutoDuctDesigns(designs: readonly AutoDuctDesign[], maxEspPa: number | null): AutoDuctResult['picks'] {
  if (!designs.length) return null;
  const fewest = Math.min(...designs.map((design) => design.errors));
  const clean = designs.map((design, index) => ({ design, index })).filter(({ design }) => design.errors === fewest);
  const withinFan = clean.filter(({ design }) => maxEspPa === null || design.requiredEspPa <= maxEspPa + 1e-6);
  const pool = withinFan.length ? withinFan : clean;
  const by = (value: (design: AutoDuctDesign) => number, tie: (design: AutoDuctDesign) => number) => pool.reduce((best, entry) => {
    const a = value(entry.design);
    const b = value(best.design);
    return a < b - 1e-9 || (Math.abs(a - b) <= 1e-9 && tie(entry.design) < tie(best.design)) ? entry : best;
  }).index;
  return {
    cheapest: by((design) => design.firstCost, (design) => design.requiredEspPa),
    lifeCycle: by((design) => design.lifeCycleCost, (design) => design.firstCost),
    quietest: by((design) => design.requiredEspPa, (design) => design.firstCost),
  };
}

/**
 * How much dearer on the model a layout may be than one built that may stand in, and still come out cheaper, until
 * one of its kind of main is built: the model is out by up to a seventh, and not alike for each kind (the user's hall
 * of 22 November: built at 1.13 times the model off a straight main, at 1.00–1.03 across the collar).
 */
const SEARCHED_MODEL_SLACK = 1.15;
/** ... and once one is: the model's error for another of that kind may be this much smaller than the least seen. */
const SEARCHED_KIND_SLACK = 0.97;
/** The searched layouts built for a service at most, those solved again from a build's findings included ... */
const SEARCHED_BUILDS = 12;
/** ... and of one kind of main, so that learning on one kind doesn't take the other's turns. */
const SEARCHED_KIND_BUILDS = 8;
/** Of layouts searched with doubling back allowed (fewer faults), the builds at most; after one with fewer faults is found, the builds more. */
const FEWER_BUILDS = 2;
const BUILDS_PAST_FEWER = 2;
/** Of the whole-layout search's time, the search itself; the rest is building and checking what it found (progress). */
const SEARCH_OF_WHOLE_LAYOUT_SHARE = 0.5;
/** The unit's time kept for the whole-layout search at most (a tenth of the limit where that is less; ms): it takes seconds. */
const WHOLE_LAYOUT_RESERVE_MS = 30_000;
/**
 * ... and its own time where the unit's is spent before it starts (as the tidy pass has TIDY_TIME_MS; ms), a third of
 * the time per unit where that is less: a project that asks for a quick answer still runs out of time (put-right's
 * "more time").
 */
const WHOLE_LAYOUT_TIME_MS = 20_000;
/** Searched layouts refused only for the fan's pressure, kept to be weighed with the whole design (the cheapest few). */
const FAN_ONLY_KEPT = 2;

/** What the whole-layout search offers: layouts that may stand in for today's, and those only the fan rule refused. */
interface SearchedOptions {
  standing: ServiceOption[];
  /** Free of faults and cheaper over their life, but needing more fan pressure than today's while the return is still to come. */
  fanOnly: ServiceOption[];
}

/**
 * A service's whole layouts searched at once (optimizer/layoutSearch.ts; every service of two or more since the user's
 * room of 1 December 2026), each built, sized and verified as any design is (no turn of it counted as designed): those
 * that may stand in for today's (`mayStand`, layoutChoice.ts), the fewest faults first, then the cheapest over its life;
 * and apart, the few refused only for the fan while the return is still to come (`fanOnly`). Where none reaches every
 * diffuser without doubling back and today's has faults, those that do are searched too (the user, 23 November: "allow
 * fewer faults"), and theirs are warnings (withToleratedDoublingBack) for the rule to count.
 *
 * As the tree router's feasibility rounds do, it learns from what is built: the cheapest on the model is built first,
 * and where a fault is found at a terminal that main is solved again without that place and takes its turn at its new
 * price (SEARCHED_BUILDS at most in all, SEARCHED_KIND_BUILDS of a kind of main), until one may stand in; after that,
 * one that can't come out cheaper than the best found is not built. Each is checked once, sized finally: its sizes are
 * tried in the optimiser's order (uncheckedSizes) up to the first that may stand in, for constant friction doesn't
 * bring them to one (the hall's chosen layout has an error at its first size until then, and gains one at its other).
 * None where the time ran out.
 */
function searchedLayoutOptions(
  ctx: ServiceCtx, shape: AutoDuctShape, basis: DuctSystemSizing, terminalAirflows: AutoDuctRequest['terminalAirflows'],
  run: {
    unitAirflowM3h: number; budgetPa: number; pricePerPa: number; fanOutletMm: number; shortOutletPenaltyPa: number; deadline: number;
    mayStand: StandIn; onProgress: (done: number) => void;
    /** Whether layouts with fewer faults are searched where none is free of them (AutoDuctRequest.searchFewerFaults). */
    fewer: boolean;
    /** Diffusers hung as the tree router hangs them: a service it designs (LayoutSearchOptions.routerTakeOffs). */
    routerTakeOffs: boolean;
  },
): SearchedOptions {
  const none: SearchedOptions = { standing: [], fanOnly: [] };
  const routed = shape === 'optimal' ? 'rect' : shape;
  const search = (reuse?: LayoutSearchWork) => searchLayouts(ctx, {
    shape: routed, basis, unitAirflowM3h: run.unitAirflowM3h, fanOutletMm: run.fanOutletMm, shortOutletPenaltyPa: run.shortOutletPenaltyPa,
    deadline: run.deadline, onProgress: (done) => run.onProgress(done * SEARCH_OF_WHOLE_LAYOUT_SHARE), routerTakeOffs: run.routerTakeOffs,
    ...(reuse ? { allowDoublingBack: true, reuse } : {}),
  });
  const first = search();
  let { layouts, timeLimited } = first;
  const relaxed = !timeLimited && !layouts.length && run.fewer && run.mayStand.fewerMayDo;
  if (relaxed) ({ layouts, timeLimited } = search(first.worked ?? undefined));
  if (timeLimited) return none;
  /** The builds allowed: fewer where doubling back was searched (each is dear: a large room's), and few once one with fewer faults is found. */
  let buildLimit = relaxed ? FEWER_BUILDS : SEARCHED_BUILDS;
  const lifeCycle = (option: ServiceOption) => option.cost.total + run.pricePerPa * option.espPa;
  const found: Array<{ option: ServiceOption; faults: number; price: number }> = [];
  /** Free of faults and cheaper than today's over their life, refused only for the fan (the return still to come). */
  const fanOnly: Array<{ option: ServiceOption; price: number }> = [];
  /** The best found so far: the fewest faults, then the cheapest over its life. */
  let best: { faults: number; price: number; model: number } | null = null;
  const faultless = () => best !== null && best.faults === 0;
  /** How far over the model each kind of main has come out at least (over its life). */
  const overModel = new Map<SearchedLayout['main'], number>();
  const waiting = [...layouts];
  const model = new SizingModel(ctx, shape, run.unitAirflowM3h);
  let builds = 0;
  const buildsOf = new Map<SearchedLayout['main'], number>();
  while (waiting.length && builds < buildLimit) {
    if (Date.now() > run.deadline) return none;
    const layout = waiting.shift()!;
    const ofKind = buildsOf.get(layout.main) ?? 0;
    if (ofKind >= SEARCHED_KIND_BUILDS) continue;
    if (best && faultless()) {
      const over = overModel.get(layout.main);
      if (over === undefined ? layout.modelCost > best.model * SEARCHED_MODEL_SLACK : layout.modelCost * over * SEARCHED_KIND_SLACK >= best.price) continue;
    }
    builds += 1;
    buildsOf.set(layout.main, ofKind + 1);
    const failures: TreeFailure[] = [];
    let culprits: string[] = [];
    let order = -1;
    for (const sized of uncheckedSizes(ctx, layout.design, model, run.budgetPa, failures)) {
      order += 1;
      if (Date.now() > run.deadline) return none;
      const settled = withToleratedDoublingBack(withForcedDoublingBack(ctx, withStubsAtCollars(ctx,
        angledOffsetOption(ctx, constantFrictionOption(ctx, sized, basis, terminalAirflows, true), basis, terminalAirflows))));
      const price = lifeCycle(settled);
      overModel.set(layout.main, Math.min(overModel.get(layout.main) ?? Infinity, price / layout.modelCost));
      // (Its other sizes come out within a little of this one: none of them cheaper than the best found.)
      if (best && faultless() && price >= best.price) break;
      const faults = run.mayStand(settled);
      if (faults === null && run.mayStand.withoutFan(settled) === 0) fanOnly.push({ option: settled, price });
      if (faults !== null && (!best || faults < best.faults || (faults === best.faults && price < best.price))) {
        if (relaxed && !best) buildLimit = Math.min(buildLimit, builds + BUILDS_PAST_FEWER);
        found.push({ option: settled, faults, price });
        best = { faults, price, model: layout.modelCost };
        culprits = [];
        if (!faults) break;
      }
      if (!order) culprits = layoutCulprits(ctx, settled);
      // (Where it is known who is at fault, that main is solved again rather than sized again.)
      if (culprits.length) break;
    }
    if (order < 0) culprits = buildCulprits(layout.design, failures);
    const again = culprits.length && !faultless() && builds < buildLimit && ofKind + 1 < SEARCHED_KIND_BUILDS ? layout.again(culprits) : null;
    if (again) {
      const before = waiting.findIndex((other) => other.searchCost > again.searchCost);
      waiting.splice(before < 0 ? waiting.length : before, 0, again);
    }
    // (How many it takes isn't known: each build takes a share of what is left.)
    run.onProgress(1 - (1 - SEARCH_OF_WHOLE_LAYOUT_SHARE) * 0.7 ** builds);
  }
  // (The fan-only ones better than any that stands, free of faults where it has some or else cheaper: the whole design
  // weighs them against the unit's fan.)
  const fanKept = fanOnly.filter((entry) => !best || best.faults > 0 || entry.price < best.price).sort((a, b) => a.price - b.price)
    .slice(0, FAN_ONLY_KEPT).map((entry) => entry.option);
  if (!best) return { standing: [], fanOnly: fanKept };
  const fewest = best.faults;
  const kept = found.filter((entry) => entry.faults === fewest).sort((a, b) => a.price - b.price).map((entry) => entry.option);
  if (!fewest) return { standing: kept, fanOnly: fanKept };
  // (Not free of faults: its note says so, and the rectangular design's other is still made: laidWhole.)
  return {
    standing: kept.map((option) => ({
      ...option,
      issues: option.issues.map((issue) => (issue.code === 'DU_AUTO_LAYOUT'
        ? { ...issue, code: 'DU_AUTO_LAYOUT_FEWER', message: `${issue.message} Not free of faults: ${fewest}, where the route it replaces had ${run.mayStand.todayFaults}.` }
        : issue)),
    })),
    fanOnly: fanKept,
  };
}

/** Issues a constant-friction report finds again (the rest of a service's issues stay). */
const REPORTED_AGAIN = new Set(['DU_AUTO_AIRFLOW', 'DU_TERMINAL_VELOCITY', 'DU_AUTO_ESP', 'DU_AUTO_NO_DATA']);

/** The bases linked at the result's system airflow, with its fan speed and typed airflow. */
export function linkedAutoDuctBases(result: Pick<AutoDuctResult, 'fanSpeed' | 'airflowM3h' | 'airflowSource'>, bases: AutoDuctSizingBases): AutoDuctSizingBases {
  const out: AutoDuctSizingBases = {};
  for (const service of ['supply', 'return'] as const) {
    const basis = bases[service];
    if (!basis) continue;
    out[service] = linkSizingBasis({
      ...basis, fanSpeed: result.fanSpeed, airflowM3h: result.airflowSource === 'entered' ? result.airflowM3h : null,
    }, result.airflowM3h);
  }
  return out;
}

/**
 * A preview design sized again by constant friction at `bases` (the routes
 * kept): each service's runs, plans, pressure, price and issues, from the
 * drawing the preview was made on. Pure.
 */
export function resizeAutoDuctDesign(
  result: AutoDuctResult,
  index: number,
  bases: AutoDuctSizingBases,
  terminalAirflows: AutoDuctRequest['terminalAirflows'],
  scene: readonly HvacElement[],
  settings: DuctDesignSettings,
): AutoDuctDesign {
  const design = result.designs[index]!;
  const removed = new Set(result.removeIds);
  const base = withReplaced(scene.filter((element) => !removed.has(element.id)), design.terminalUpdates);
  const linked = linkedAutoDuctBases(result, bases);
  let runs = [...design.runs];
  const services = design.services.map((service): AutoDuctServiceResult => {
    const basis = linked[service.service];
    const root = service.runs.find((run) => readDuctRunSpec(run)?.start.kind === 'unit-port');
    if (!basis || !root) return service;
    // The fan check is the design's (supply + return together: selectAutoDuctDesign), not each service's alone.
    const sized = sizeDuctSystem([...base, ...runs], root.id, { basis, espCheck: false, ...(terminalAirflows ? { terminalAirflows } : {}) }, settings);
    const byId = new Map(sized.runs.map((run) => [run.id, run]));
    runs = runs.map((run) => byId.get(run.id) ?? run);
    const report = sized.report;
    const after = [...base, ...runs];
    let hangers = 0;
    let straps = 0;
    for (const plan of report.plans) {
      for (const hanger of getDuctSupportPlan(plan, after, settings).hangers) {
        if (hanger.kind === 'strap') straps += 1;
        else hangers += 1;
      }
    }
    const firstLegs = new Map(report.plans.map((plan) => [plan.elementId, plan.spec.legs[0]]));
    return {
      ...service,
      label: service.label.includes('constant friction') ? service.label : `${service.label.replace(/ \(equal friction\)$/, '')} · constant friction`,
      runs: service.runs.map((run) => byId.get(run.id) ?? run),
      plans: report.plans,
      pressure: report.pressure,
      trunkSections: trunkSectionsOf(report),
      cost: priceDuctPlans(report.plans, settings, hangers, straps, filterPanelsServed(report.plans, after)),
      issues: [...service.issues.filter((issue) => !issue.runId && !REPORTED_AGAIN.has(issue.code) && !issue.code.startsWith('DU_SIZE_')), ...report.issues],
      terminals: service.terminals.map((terminal) => {
        const sizedTerminal = report.terminals.find((entry) => entry.terminalId === terminal.terminalId);
        const first = terminal.runId ? firstLegs.get(terminal.runId) : undefined;
        return sizedTerminal ? {
          ...terminal, airflowM3h: sizedTerminal.airflowM3h, fixed: sizedTerminal.fixed, neckVelocityMs: sizedTerminal.neckVelocityMs,
          branchDiameterMm: first ? Math.round(first.diameterMm ?? first.widthMm) : terminal.branchDiameterMm,
        } : terminal;
      }),
      sizingReport: report,
    };
  });
  const cost = addCosts(services.flatMap((service) => (service.cost ? [service.cost] : [])));
  const requiredEspPa = services.reduce((sum, service) => sum + (service.pressure?.indexPa ?? 0), 0) + (result.outsideEspPa ?? 0);
  const energyCost = result.pricePerPa * requiredEspPa;
  return {
    ...design,
    label: services.map((service) => service.label).join(' · '),
    services, runs, cost, firstCost: cost.total, requiredEspPa, energyCost, lifeCycleCost: cost.total + energyCost,
    errors: services.reduce((sum, service) => sum + (service.sizingReport?.errors ?? 0), 0),
    warnings: services.reduce((sum, service) => sum + (service.sizingReport?.warnings ?? 0), 0),
  };
}

/** Whether a result's shown design is clean: runs, and no error. */
function cleanAutoDuct(result: AutoDuctResult): boolean {
  return result.runs.length > 0 && (result.designs[result.selected]?.errors ?? 1) === 0
    // A service asked for that got no layout at all in this shape: the design covers the rest only, however clean.
    && !result.staticServices.some((service) => service.issues.some((issue) => issue.code === 'DU_AUTO_NO_LAYOUT'));
}

/**
 * A system rectangular throughout costs at most this many times the same
 * system with a rectangular main and round branches (its rectangular branches
 * and square-to-rounds cost more: 1.1–1.2 times where its branches run
 * straight to the terminals). Past it, they wind round to reach the spigots
 * straight (twice the duct or more), and it is not the design.
 */
export const RECTANGULAR_COST_LIMIT = 1.5;

/**
 * The design for a request rectangular throughout, given that design and the
 * same request with a rectangular main and round branches: rectangular where
 * it is clean and within RECTANGULAR_COST_LIMIT of the other; else the other
 * (where that is clean), saying why. Neither clean: the rectangular attempt,
 * with its issues.
 */
export function chooseRectangularDesign(rectangular: AutoDuctResult, alternative: AutoDuctResult): AutoDuctResult {
  if (!cleanAutoDuct(alternative)) return rectangular;
  // (Kept with the result's own issues too: they stay when another of its designs is shown.)
  const instead = (message: string): AutoDuctResult => {
    const note: AutoDuctIssue = { code: 'DU_AUTO_SHAPE', severity: 'info', message };
    return { ...alternative, issues: [note, ...alternative.issues], baseIssues: [note, ...alternative.baseIssues] };
  };
  if (!cleanAutoDuct(rectangular)) {
    return instead('No clean layout rectangular throughout fits these terminals (each rectangular branch needs a straight for its square-to-round before its runout): designed with a rectangular main and round branches instead.');
  }
  // (Clean but reaching a terminal by doubling back, where the other reaches every one straight.)
  if (doublesBack(rectangular) && !doublesBack(alternative)) {
    return instead('Rectangular throughout reaches a terminal here only by doubling back (its duct goes away from it and comes back): designed with a rectangular main and round branches instead, which reaches every terminal straight.');
  }
  const own = rectangular.designs[rectangular.selected]!.firstCost;
  const other = alternative.designs[alternative.selected]!.firstCost;
  if (own <= RECTANGULAR_COST_LIMIT * other + 1e-6) return rectangular;
  const ratio = own / Math.max(other, 1e-6);
  return instead(`Rectangular throughout would cost ${formatCost(own, rectangular.currency)} here, ${ratio.toFixed(1)} times a rectangular main with round branches (${formatCost(other, alternative.currency)}): its branches would wind round to reach the terminals' spigots straight. Designed with a rectangular main and round branches instead.`);
}

/** Whether every service of the clean design shown was laid by the whole-layout search, which takes none with a fault. */
function laidWhole(result: AutoDuctResult): boolean {
  return cleanAutoDuct(result)
    && result.designs[result.selected]!.services.every((service) => service.issues.some((issue) => issue.code === 'DU_AUTO_LAYOUT'));
}

/**
 * Auto duct in the shape asked. Rectangular throughout is designed alongside
 * a rectangular main with round branches, and kept where it fits cleanly at a
 * sensible cost (chooseRectangularDesign); else the other, and the result says
 * why. Not alongside where the search laid all of it (laidWhole): that fits
 * cleanly with no doubling back of its own, and its branches are straight,
 * where what the cost is compared for is branches winding round to their
 * spigots.
 */
export function generateAutoDuctInShape(scene: readonly HvacElement[], request: AutoDuctRequest, settings: DuctDesignSettings, deadline?: number): AutoDuctResult {
  const started = Date.now();
  // The unit's time (Time per unit): shared by its designs, never each its own (the user's room of 1 December 2026 took
  // over half an hour as each design, and each retry, had a fresh five minutes). `deadline`: what the unit has left in
  // this run (ductUnitClock.ts); absent, the whole time per unit from now.
  const unitDeadline = deadline ?? started + settings.autoTimeBudgetMs;
  const rectangular = (request.shape ?? DEFAULT_AUTO_DUCT_SHAPE) === 'rectangular';
  // (The progress bar's share of each design: the first has two routers, the second one; for a unit laid by zoned
  // designs, see RECTANGULAR_FIRST_SHARE_ZONED.)
  let share = RECTANGULAR_FIRST_SHARE;
  if (rectangular) {
    const wanted = new Set(request.terminalIds);
    const counts = { supply: 0, return: 0 };
    for (const element of scene) {
      if (!wanted.has(element.id)) continue;
      const service = readDuctTerminalSpec(element)?.service;
      if ((service === 'supply' || service === 'return') && request.services[service]) counts[service] += 1;
    }
    if (counts.supply > GROUPED_MAX_TERMINALS || counts.return > GROUPED_MAX_TERMINALS) {
      share = counts.supply && counts.return ? RECTANGULAR_FIRST_SHARE_ZONED.two : RECTANGULAR_FIRST_SHARE_ZONED.one;
    }
  }
  // The tree router's answers the two designs can share (optimizer/routeCallShare.ts): the same question, the same answer.
  const routeCalls = rectangular ? newRouteCallShare() : undefined;
  // Rectangular throughout: the first design searches within its share of the unit's time (the share it takes of the
  // progress bar), so the second always has the rest; one design alone, all of it.
  const firstDeadline = rectangular ? started + Math.max(0, unitDeadline - started) * share : unitDeadline;
  const result = workRange(0, rectangular ? share : 1, () => generateAutoDuct(scene, request, settings, routeCalls, firstDeadline));
  if (!rectangular) return result;
  if (laidWhole(result)) {
    // (Its second design is not made: this unit's time says nothing of the computer's pace to the progress bar.)
    cutWork();
    return result;
  }
  return chooseRectangularDesign(result, workRange(share, 1, () => generateAutoDuct(scene, { ...request, shape: 'rect', searchFewerFaults: false }, settings, routeCalls, unitDeadline)));
}

/** Of a rectangular-throughout design, the share of its time the first of its two designs takes (for the progress bar). */
const RECTANGULAR_FIRST_SHARE = 0.65;
/**
 * ... of a unit laid by zoned designs. Its second design gets the first's zones again where its service's obstacles are
 * the same (zonedDesigns keeps them): with one service it is quick, nine tenths of the time the first's (the user's
 * room of 19 November, Open Space 1); with two, the second service's obstacles are the first's runs, sized otherwise,
 * and it is designed again, about half (the second room, the IntelliPak hall).
 */
const RECTANGULAR_FIRST_SHARE_ZONED = { one: 0.9, two: 0.55 };
/**
 * How much faster than the trunk velocity the deepest duct a void takes may carry a service's air before Auto route
 * stops without searching (practice: half as fast again is past any main a low-pressure system runs; within it the
 * main runs faster to its first take-offs, with a warning, as before).
 */
const VOID_STOP_RATIO = 1.5;
/**
 * What a void too shallow for a service gives, and what it needs (ceilingClearance.ts, the layout's room under the
 * soffit inverted): `overCap`, the deepest duct it takes and how fast that carries the air (null: it takes none).
 */
function voidShortfallOf(
  at: { service: DuctService; settings: DuctDesignSettings; round: boolean; airflowM3h: number; floorMm: number; insulationMm: number; terminals: readonly HvacElement[]; atTerminals: boolean },
  overCap: { section: DuctLeg; velocityMs: number; capMs: number } | null,
): VoidShortfall {
  const soffitMm = resolveSoffitZ(at.settings);
  const need = voidNeed({ service: at.service, settings: at.settings, round: at.round, airflowM3h: at.airflowM3h, soffitMm, floorMm: at.floorMm, insulationMm: at.insulationMm, terminals: at.terminals });
  return {
    service: at.service, soffitMm: Math.round(soffitMm), neededSoffitMm: need.neededSoffitMm, floorMm: Math.round(at.floorMm),
    floorAtTerminals: at.atTerminals, heightMm: Math.max(0, need.heightMm), airflowM3h: Math.round(at.airflowM3h),
    deepest: overCap?.section ?? null, velocityMs: overCap?.velocityMs ?? null, capMs: overCap?.capMs ?? sizingLimits(at.settings, at.service, 'trunk').maxVelocityMs,
    main: need.main, binding: need.binding, terminalIds: need.terminalIds, ceilingFaceMm: getActiveRoutingBuilding()?.ceilingFaceMm ?? null,
  };
}

/** The shortfall of a service in its own context (its terminals, its floor, its shape). */
function serviceShortfall(ctx: ServiceCtx, shape: AutoDuctShape, airflowM3h: number, overCap: { section: DuctLeg; velocityMs: number; capMs: number } | null,
  at: { bottomZ: number; insulationMm: number; atTerminals: boolean }): VoidShortfall {
  return voidShortfallOf({
    service: ctx.service, settings: ctx.settings, round: shape === 'round', airflowM3h, floorMm: at.bottomZ, insulationMm: at.insulationMm,
    terminals: ctx.terminals.map((terminal) => terminal.element), atTerminals: at.atTerminals,
  }, overCap);
}

/** The shortfall as the unit's card says it (its reason for no layout), in its own numbers. */
function voidShortfallMessage(shortfall: VoidShortfall, settings: DuctDesignSettings): string {
  const floor = shortfall.floorAtTerminals
    ? `the terminals' spigots (${shortfall.floorMm - ductVoidGaps(settings).spigotMm} mm)` : `the duct's connection (${shortfall.floorMm} mm)`;
  const fits = shortfall.deepest && shortfall.velocityMs !== null
    ? `The deepest duct that fits, ${legLabel(shortfall.deepest)}, would carry ${shortfall.airflowM3h} m³/h at ${shortfall.velocityMs.toFixed(1)} m/s (limit ${shortfall.capMs} m/s).`
    : 'No duct fits there at all.';
  const needs = shortfall.main && shortfall.neededSoffitMm !== null
    ? shortfall.binding === 'terminals'
      ? `Its terminals' boxes need the soffit at ${shortfall.neededSoffitMm} mm or higher, which leaves room for a main of about ${legLabel(shortfall.main)} and its runouts.`
      : `It needs a main of about ${legLabel(shortfall.main)} and room for the runouts to bend down to their spigots: the soffit at ${shortfall.neededSoffitMm} mm or higher.`
    : 'No duct a ceiling void takes carries it within the limit: share the air among more units.';
  const boxes = shortfall.terminalIds.length && shortfall.binding !== 'terminals'
    ? ` ${shortfall.terminalIds.length} of its terminals' boxes do not fit under the soffit either.` : '';
  return `The ceiling void is too shallow for the ${shortfall.service} ducts: ${shortfall.heightMm} mm of duct height between ${floor} and the soffit `
    + `(${shortfall.soffitMm} mm). ${fits} ${needs}${boxes}`;
}

/** Of one design, the share of its time the whole designs take, after every service (for the progress bar). */
const DESIGNS_SHARE = 0.05;
/**
 * Of a service, the shares of its time (for the progress bar): its candidate layouts, then those and their sizing as
 * seeds, then its routers; the rest is the sizing after.
 */
const SERVICE_CANDIDATES_SHARE = 0.08;
const SERVICE_SEEDS_SHARE = 0.15;
const SERVICE_ROUTERS_SHARE = 0.75;
/**
 * A large service (laid by its zoned designs, no routers): the part of its routers' share its zones take, as they are
 * laid (zonedDesign's onProgress); the rest its zoned designs' sizing and feasibility rounds.
 */
const ZONES_OF_ROUTERS_SHARE = 0.8;
/**
 * Of a large service, where its whole-layout search's ticks start (for the progress bar): past its zones' and their
 * sizing's. (Squeezing those to make it room put the bar up to 16 points further off on the saved big rooms, where
 * the search is mostly a few percent of the time: replayed.)
 */
const WHOLE_LAYOUT_FROM = SERVICE_SEEDS_SHARE + SERVICE_ROUTERS_SHARE;
/**
 * Of a rectangular-throughout unit, what its first design takes once its supply is laid whole and its return is as
 * large: most likely that is laid whole too, and no second design is made (laidWhole).
 */
const LAID_WHOLE_FIRST_SHARE = 0.9;

/** The result with some designs replaced (by index), its picks found again and the shown one kept. */
export function withAutoDuctDesigns(result: AutoDuctResult, replaced: ReadonlyMap<number, AutoDuctDesign>, sizing: AutoDuctSizingBases, terminalAirflowUpdates: HvacElement[]): AutoDuctResult {
  const designs = result.designs.map((design, index) => replaced.get(index) ?? design);
  const next: AutoDuctResult = {
    ...result, designs, sizing: linkedAutoDuctBases(result, sizing), terminalAirflowUpdates,
    picks: pickAutoDuctDesigns(designs, result.maxEspPa),
    // A certificate's model gap compares the optimiser's own sizes, no longer shown.
    certificate: result.certificate ? { ...result.certificate, modelGapPct: null } : null,
  };
  return selectAutoDuctDesign(next, result.selected);
}

/**
 * The terminals a design changes: the spigots it turns and the airflows it
 * sets (a terminal both turned and given an airflow: the turned one carries
 * the airflow).
 */
export function autoDuctTerminalUpdates(result: Pick<AutoDuctResult, 'terminalUpdates' | 'terminalAirflowUpdates'>): HvacElement[] {
  const turned = result.terminalUpdates ?? [];
  const airflow = new Map((result.terminalAirflowUpdates ?? []).map((element) => [element.id, element]));
  return [
    ...turned.map((element) => {
      const set = airflow.get(element.id);
      return set ? { ...element, properties: { ...element.properties, terminal: { ...(element.properties.terminal as object), designAirflowM3h: (set.properties.terminal as { designAirflowM3h?: number | null }).designAirflowM3h ?? null } } } : element;
    }),
    ...[...airflow.values()].filter((element) => !turned.some((entry) => entry.id === element.id)),
  ];
}

/** The store updates that turn terminals' spigots as a design has them (their terminal properties only). */
export function terminalSpigotUpdates(elements: readonly HvacElement[]): Array<{ id: string; updates: Partial<HvacElement> }> {
  return elements.map((element) => ({ id: element.id, updates: { properties: element.properties } }));
}

let generation = 0;
/** Routing rounds the feasibility loop may add to the first (each learns from what failed). */
const FEASIBILITY_ROUNDS = 10;
/** Terminals per group when there are more than the exact search takes (a row, or a run of one). */
const ROUTER_GROUP_SIZE = 4;
/** Rounds of a zoned design's feasibility loop after its first (each re-routes only the zones something failed in). */
const ZONED_ROUNDS = 4;

/**
 * Routes, sizes and verifies a unit's ducts. The request's walls and rooms are
 * the building its plans read while it works (set and restored, so a worker
 * plans against the building it was sent). `routeCalls`: tree-router answers
 * shared with the unit's other design (generateAutoDuctInShape), each taken
 * only for exactly the same question (optimizer/routeCallShare.ts).
 * `deadline` (epoch ms): when this design's search stops, the unit's time
 * shared among its designs (ductUnitClock.ts); absent, the time per unit from
 * now.
 */
export function generateAutoDuct(scene: readonly HvacElement[], request: AutoDuctRequest, settings: DuctDesignSettings, routeCalls?: RouteCallShare, deadline?: number): AutoDuctResult {
  const walls = ductWallsFromInputs(request.walls ?? []);
  const rooms: readonly DuctRoomOutline[] = request.rooms ?? [];
  return withActiveDuctBuilding(walls, rooms, () => designUnitDucts(scene, request, settings, walls, rooms, routeCalls, deadline));
}

function designUnitDucts(
  scene: readonly HvacElement[], request: AutoDuctRequest, settings: DuctDesignSettings, walls: readonly DuctWall[], rooms: readonly DuctRoomOutline[],
  routeCalls?: RouteCallShare, deadlineAt?: number,
): AutoDuctResult {
  const started = Date.now();
  // Past this the search stops and keeps the best verified design (said as time-limited): a safety net far above what a
  // design takes, so below it no decision depends on the clock.
  const designDeadline = deadlineAt ?? started + settings.autoTimeBudgetMs;
  const unit = scene.find((element) => element.id === request.unitId);
  let counter = 0;
  // Unique across calls in the same millisecond (Auto route designs several units in a row).
  const stamp = `${Date.now().toString(36)}${(generation += 1).toString(36)}`;
  const ids = () => `${AUTO_DUCT_ID_PREFIX}${stamp}-${(counter += 1)}`;
  const shape: AutoDuctShape = request.shape ?? DEFAULT_AUTO_DUCT_SHAPE;
  const result: AutoDuctResult = {
    unitId: request.unitId, unitLabel: unit?.label || unit?.modelLabel || 'Unit', fanSpeed: request.fanSpeed,
    airflowM3h: null, airflowSource: null, maxEspPa: null, requiredEspPa: null, services: [], runs: [], removeIds: [], terminalUpdates: [], issues: [],
    designs: [], picks: null, selected: 0, pricePerPa: 0, currency: settings.econCurrency, certificate: null, baseIssues: [], staticServices: [],
    sizing: null, terminalAirflowUpdates: [], shape, ...(request.outsideEspPa ? { outsideEspPa: request.outsideEspPa } : {}),
  };
  if (!unit) {
    result.issues.push({ code: 'DU_AUTO_NO_PORT', severity: 'error', message: 'The unit is not in the drawing.' });
    return result;
  }
  const air = readUnitAirData(unit);
  // Typed in the card, else the unit's own Airflow field (L/s), else its data at the fan speed.
  const unitLps = typeof unit.properties.airflowLps === 'number' && unit.properties.airflowLps > 0 ? unit.properties.airflowLps : null;
  const airflow = request.airflowM3h && request.airflowM3h > 0 ? request.airflowM3h
    : unitLps ? unitLps * 3.6
      : air.airflowM3h?.[request.fanSpeed] ?? null;
  result.airflowM3h = airflow;
  result.airflowSource = request.airflowM3h && request.airflowM3h > 0 ? 'entered' : unitLps ? 'unit' : airflow ? 'manufacturer' : null;
  result.maxEspPa = air.maxEspPa;
  if (!airflow) {
    result.issues.push({ code: 'DU_AUTO_NO_DATA', severity: 'error', message: `${result.unitLabel} has no airflow data: enter its airflow to size the ducts.` });
    return result;
  }
  result.pricePerPa = energyPricePerPa(airflow, settings);
  // Constant friction: each service's basis, linked at the system airflow (the typed one or the fan speed's).
  const bases: AutoDuctSizingBases = {};
  for (const service of ['supply', 'return'] as const) {
    const basis = request.sizing?.[service];
    if (basis) bases[service] = linkSizingBasis({ ...basis, fanSpeed: request.fanSpeed, airflowM3h: request.airflowM3h && request.airflowM3h > 0 ? request.airflowM3h : null }, airflow);
  }
  result.sizing = Object.keys(bases).length ? bases : null;
  const airflows = request.terminalAirflows;
  const collars = request.collarEntry && request.collarEntry !== 'as-set' ? request.collarEntry : null;
  // The terminals as the card sets them (their airflow, their collar): written with the runs, and designed for.
  const asSet = (element: HvacElement) => terminalWithCollar(terminalWithAirflow(element, airflows), collars);
  result.terminalAirflowUpdates = scene.filter((element) => request.terminalIds.includes(element.id) && isDuctTerminalElement(element))
    .map(asSet).filter((element) => !scene.includes(element));
  if (collars) scene = scene.map((element) => (request.terminalIds.includes(element.id) && isDuctTerminalElement(element) ? terminalWithCollar(element, collars) : element));
  const ports = listAirPorts(scene).filter((port) => port.unitId === unit.id);
  const terminalPorts = listTerminalPorts(scene);
  const requested = scene.filter((element) => request.terminalIds.includes(element.id) && isDuctTerminalElement(element));
  // A terminal behind its collar: where one quarter turn puts every terminal of the unit ahead, the turn is the fix
  // (advised; Auto route's auto-turn makes it). Where none does (terminals on more than one side), the router may go
  // round the unit to it.
  const turn = unitTurnToFaceTerminals(unit, requested);
  const reachBehind = !(turn && turn.ahead === turn.total);
  // A packaged unit's ducts reach the void through connections of their own (a drop through the roof, or up beside
  // the outside wall and through it), fixed by the unit: both are made first, so each service's design keeps clear of
  // the other's, and each is designed from its end, a collar in the void that carries it.
  // A split air handler's likewise (airHandlerDuctConnection.ts): up from its top collar, or out of a side collar and
  // up, into the void; none where its collar is at the duct's level already (hung in the void).
  const connections = new Map<DuctService, PackagedConnectionResult>();
  /** Each connection's floor in the void: its terminals' highest spigot and the gap over it (null: no terminals). */
  const connectionFloors = new Map<DuctService, number | null>();
  const airHandler = unit.type === 'air-handler';
  if (isPackagedUnit(unit) || airHandler) {
    for (const service of ['supply', 'return'] as const) {
      const own = ports.find((candidate) => candidate.kind === service);
      if (!own || !request.services[service]) continue;
      const lips = requested.flatMap((element) => {
        const lip = readDuctTerminalSpec(element)?.service === service ? terminalPorts.find((candidate) => candidate.unitId === element.id)?.lip : undefined;
        return lip ? [lip] : [];
      });
      // Over the terminals: their plenums' tops, under the duct's insulation and a margin.
      const plenumTops = requested.flatMap((element) => {
        const top = readDuctTerminalSpec(element)?.service === service ? terminalBoxOf(element)?.bounds.maxZ : undefined;
        return top === undefined ? [] : [top];
      });
      const insulationMm = serviceInsulationMm(settings, service);
      const input = {
        unit, port: own, insulationMm, settings, walls, rooms, soffitZ: resolveSoffitZ(settings),
        // (An air handler's: only the collars whose ducts this design makes stand in the way.)
        others: ports.filter((candidate) => candidate !== own && (!airHandler || request.services[candidate.kind])),
        towards: lips.length ? { x: lips.reduce((sum, lip) => sum + lip.x, 0) / lips.length, y: lips.reduce((sum, lip) => sum + lip.y, 0) / lips.length } : null,
        // (A packaged unit's ducts in the void keep the Route defaults' gap over the terminals' spigots: their runouts' room.)
        floorZ: lips.length ? Math.max(...lips.map((lip) => lip.z)) + ductVoidGaps(settings).spigotMm : null,
        overTerminalsZ: plenumTops.length ? Math.max(...plenumTops) + insulationMm + PACKAGED_OVER_PLENUM_MM : null,
      };
      const made = airHandler ? airHandlerDuctConnection(input) : packagedDuctConnection(input);
      if (made) connections.set(service, made);
      connectionFloors.set(service, input.floorZ);
    }
  }
  let removed = new Set<string>();
  const work: ServiceWork[] = [];
  /** Runs the services optimised so far will most likely keep (their best life-cycle option): the next service avoids them. */
  const context: HvacElement[] = [];
  let trees = 0;
  let realised = 0;
  /** Every service's trees came from the exact router (within its terminal limit). */
  let exact = true;
  let routerMs = 0;
  let sizingMs = 0;
  /** Feasibility loop: routing rounds after the first, and cuts learnt from the exact checks. */
  let feasibilityRounds = 0;
  let cutsLearnt = 0;
  let grouped = false;
  let timeLimited = false;
  // The progress bar: each service's part of this design, by its terminals (autoRouteWork.ts; nothing reads it here).
  const serviceTerminals = { supply: 0, return: 0 };
  for (const element of requested) {
    const service = readDuctTerminalSpec(element)?.service;
    if ((service === 'supply' || service === 'return') && request.services[service]) serviceTerminals[service] += 1;
  }
  const servicePart = (service: 'supply' | 'return') => (serviceTerminals.supply + serviceTerminals.return
    ? (1 - DESIGNS_SHARE) * serviceTerminals[service] / (serviceTerminals.supply + serviceTerminals.return) : 0);
  const tickService = (service: 'supply' | 'return', fraction: number, mark: string) =>
    tickWork((service === 'return' ? servicePart('supply') : 0) + servicePart(service) * fraction, mark);

  // (A service its void cannot take: the unit's other service is not searched either.)
  let voidStopped: DuctService | null = null;
  for (const service of ['supply', 'return'] as const) {
    if (!request.services[service]) continue;
    const group = requested.filter((element) => readDuctTerminalSpec(element)?.service === service);
    if (!group.length) continue;
    tickService(service, 0, service);
    const serviceResult: AutoDuctServiceResult = {
      service, layout: null, airflowM3h: airflow, runs: [], removeIds: [], terminalUpdates: [], terminals: [], trunkSections: [], plans: [], pressure: null, issues: [], candidates: [],
      label: '', shape, cost: null,
    };
    if (voidStopped) {
      serviceResult.issues.push({ code: 'DU_AUTO_NO_LAYOUT', severity: 'error', service, message: `Not designed: the ${voidStopped} ducts cannot be run in this void, and the unit is designed whole.` });
      result.staticServices.push(serviceResult);
      continue;
    }
    const unitPort = ports.find((candidate) => candidate.kind === service);
    if (!unitPort) {
      serviceResult.issues.push({ code: 'DU_AUTO_NO_PORT', severity: 'error', service, message: `${result.unitLabel} has no ${service} collar.` });
      result.staticServices.push(serviceResult);
      continue;
    }
    // The duct already on this collar: replaced (with its branches) or left alone.
    const existing = scene.filter((element) => {
      if (!isDuctElement(element)) return false;
      const start = readDuctRunSpec(element)?.start;
      return start?.kind === 'unit-port' && start.unitId === unit.id && start.portId === unitPort.portId;
    });
    if (existing.length && !request.rebuildExisting) {
      serviceResult.issues.push({ code: 'DU_AUTO_OCCUPIED', severity: 'error', service, message: `The ${service} collar already has a duct; tick Rebuild existing to replace it.` });
      result.staticServices.push(serviceResult);
      continue;
    }
    const removeIds = existing.flatMap((element) => removalTree(element.id, scene));
    serviceResult.removeIds = removeIds;
    removed = new Set([...removed, ...removeIds]);
    const baseScene = [...scene.filter((element) => !removed.has(element.id)), ...context];
    // Terminals another duct already serves stay as they are.
    const servedBy = new Map<string, string>();
    for (const element of baseScene) {
      const end = isDuctElement(element) ? readDuctRunSpec(element)?.end : null;
      if (end?.kind === 'terminal') servedBy.set(end.terminalId, element.id);
    }
    const free = group.filter((element) => {
      if (!servedBy.has(element.id)) return true;
      serviceResult.issues.push({ code: 'DU_AUTO_CONNECTED', severity: 'warning', service, message: `${element.label || 'A terminal'} is already connected to another duct; it is left as it is.` });
      return false;
    });
    if (!free.length) {
      result.staticServices.push(serviceResult);
      continue;
    }
    const insulation = serviceInsulationMm(settings, service);
    // A packaged unit's service is designed from its connection's end (made above).
    let port: DuctAirPort = unitPort;
    const made = connections.get(service);
    if (made) {
      const floorMm = connectionFloors.get(service) ?? null;
      if (!made.ok && made.voidTooShallow && floorMm !== null) {
        // The void takes no duct between the terminals' spigots and the soffit (the user's hall of 21 November: a 300 mm
        // void, diffusers 435 mm tall): said as a void too shallow, with the level it needs, never as a missing collar.
        // The unit's other service waits for the void too, as below.
        const shares = shareAirflow(airflow, free.map((element) => ({ id: element.id, spec: readDuctTerminalSpec(terminalWithAirflow(element, airflows))! })));
        const shortfall = voidShortfallOf({
          service, settings, round: shape === 'round', airflowM3h: shares.reduce((sum, share) => sum + share.airflowM3h, 0), floorMm, insulationMm: insulation,
          terminals: free, atTerminals: true,
        }, null);
        serviceResult.voidShortfall = shortfall;
        serviceResult.issues.push({ code: 'DU_AUTO_NO_LAYOUT', severity: 'error', service, message: voidShortfallMessage(shortfall, settings) });
        result.staticServices.push(serviceResult);
        voidStopped = service;
        cutWork();
        continue;
      }
      if (!made.ok) {
        serviceResult.issues.push({ code: 'DU_AUTO_NO_PORT', severity: 'error', service, message: made.message });
        result.staticServices.push(serviceResult);
        continue;
      }
      port = made.connection.entry;
    }
    const frame: Frame = { origin: { x: port.lip.x, y: port.lip.y }, n: port.normal, t: legNormal(port.normal) };
    const shares = shareAirflow(airflow, free.map((element) => ({ id: element.id, spec: readDuctTerminalSpec(terminalWithAirflow(element, airflows))! })));
    const total = shares.reduce((sum, share) => sum + share.airflowM3h, 0);
    if (Math.abs(total - airflow) > airflow * 0.1) {
      serviceResult.issues.push({ code: 'DU_AUTO_AIRFLOW', severity: 'warning', service, message: `The ${service} terminals add up to ${Math.round(total)} m³/h, not the unit's ${Math.round(airflow)} m³/h.` });
    }
    const neckCap = service === 'return' ? settings.autoMaxNeckVelocityReturnMs : settings.autoMaxNeckVelocitySupplyMs;
    const terminals: TerminalCtx[] = free.flatMap((element, index) => {
      const spec = readDuctTerminalSpec(element)!;
      const tport = terminalPorts.find((candidate) => candidate.unitId === element.id);
      if (!tport) return [];
      const share = shares[index]!;
      const neck = spec.neckDiameterMm;
      const velocity = neckVelocityMs(spec, share.airflowM3h);
      if (velocity > neckCap + 1e-6) {
        // (Among the necks it may grow to: the usual ones, to Ø300, unless it is a large unit's.)
        const better = neckForAirflow(share.airflowM3h, neckCap, growableNecksMm(spec));
        serviceResult.issues.push({
          code: 'DU_TERMINAL_VELOCITY', severity: 'warning', service, point: { x: tport.lip.x, y: tport.lip.y },
          message: `${element.label || 'Terminal'}: ${velocity.toFixed(1)} m/s in its Ø${neck} neck at ${Math.round(share.airflowM3h)} m³/h (cap ${neckCap} m/s)${better ? `; a Ø${better} neck keeps it within` : '; use a larger terminal or split the airflow'}.`,
        });
      }
      const branch = sizeRound(share.airflowM3h, sizingLimits(settings, service, 'branch'), ductRoundSizesMm(settings), { minimumMm: neck });
      const placed: TerminalCtx = {
        element, spec, port: tport, lip: toLocal(frame, tport.lip), normal: cardinal(dirToLocal(frame, tport.normal)),
        airflowM3h: share.airflowM3h, fixed: share.fixed, neck, branch, dropPa: terminalPressureDropPa(spec, share.airflowM3h, settings),
      };
      return [placed];
    });
    const bottomZ = port.lip.z - port.heightMm / 2;
    const maxHeightMm = Math.max(0, resolveSoffitZ(settings) - bottomZ - soffitGapMm(ductVoidGaps(settings).hangerMm, insulation));
    if (maxHeightMm < port.heightMm) {
      serviceResult.issues.push({ code: 'DU_AUTO_VOID', severity: 'warning', service, message: `Only ${Math.round(maxHeightMm)} mm between the duct's bottom and the soffit.` });
    }
    // Obstacles in the local frame, with their height bands.
    const obstacles: ServiceCtx['obstacles'] = [];
    for (const element of baseScene) {
      if (isDuctElement(element) || isRefrigerantPipeElementType(element.type) || isCondensatePipe(element)) continue;
      if (isDuctTerminalElement(element)) {
        const box = terminalBoxOf(element);
        if (box) obstacles.push({ ...boxToLocal(frame, footprintCorners(element), 0, element.id), zMin: box.bounds.minZ, zMax: box.bounds.maxZ });
        continue;
      }
      if (element.width <= 0 || element.depth <= 0) continue;
      obstacles.push({ ...boxToLocal(frame, footprintCorners(element), 0, element.id), zMin: element.elevation, zMax: element.elevation + Math.max(element.height, 1) });
    }
    // Other ducts (in the drawing, and the other service's design) as their solids: an elbow's sweep, a take-off or a
    // runout is as much in the way as a straight. Straights along one line in one box.
    // Each may be crossed under or over where a crossover fits (the project allows it): its band goes with it, and
    // the realiser gets it in world terms to build the crossover on a run that passes it.
    const ductObstacles: ServiceCtx['obstacles'] = [];
    const crossedDucts: CrossedDuct[] = [];
    for (const element of baseScene) {
      if (!isDuctElement(element)) continue;
      for (const volume of ductRouteVolumes(element, baseScene, settings)) {
        const band = { bottomZ: volume.zMin, topZ: volume.zMax };
        ductObstacles.push({ ...boxToLocal(frame, volume.corners, volume.padMm, element.id), zMin: volume.zMin, zMax: volume.zMax, ...(settings.autoDuctCrossovers ? { crossable: band } : {}) });
        const xs = volume.corners.map((corner) => corner.x);
        const ys = volume.corners.map((corner) => corner.y);
        crossedDucts.push({ id: element.id, minX: Math.min(...xs) - volume.padMm, maxX: Math.max(...xs) + volume.padMm, minY: Math.min(...ys) - volume.padMm, maxY: Math.max(...ys) + volume.padMm, ...band });
      }
    }
    obstacles.push(...mergeRouteObstacles(ductObstacles));
    // (A duct's straights in one box each way, as the router has them: a run crossing at a joint meets one duct.)
    const mergedDucts = mergeRouteObstacles(crossedDucts.map((duct) => ({ ...duct, zMin: duct.bottomZ, zMax: duct.topZ })))
      .map(({ zMin: _zMin, zMax: _zMax, ...duct }) => duct as CrossedDuct);
    // Walls in their own height band (a duct above a wall's top passes over it): a duct keeps its clearance off
    // them like any other obstacle, unless the system may pass through them (below).
    for (const wall of walls) {
      obstacles.push({ ...boxToLocal(frame, [wall.a, wall.b], wall.thicknessMm / 2, wall.id), zMin: wall.baseZ, zMax: wall.topZ });
    }
    // A packaged unit's other connection (its drop, or its rise and wall entry) and the straight past its entry: as
    // built, insulation included (the routes keep their own clearance off it; side by side, the two are 100 mm apart).
    for (const [other, connection] of connections) {
      if (other === service || !connection.ok) continue;
      const stub = exitLengthMm(connection.connection.entry);
      packagedConnectionVolumes(connection.connection, serviceInsulationMm(settings, other), stub).forEach((volume, index) => {
        obstacles.push({ ...boxToLocal(frame, volume.corners, 0, `${unit.id}:${other}-connection-${index}`), zMin: volume.zMin, zMax: volume.zMax });
      });
    }
    // Its own connection too, behind the collar in the void the service is designed from (the drop and the run to
    // the collar): no route of its own may pass through it (a branch laid along the collar's face ran through the
    // drop's bottom elbow). What lies ahead of the collar's lip is the start of the tree itself.
    const behindCollar = new Set([unit.id]);
    if (made?.ok) {
      packagedConnectionVolumes(made.connection, insulation, 0).slice(0, -1).forEach((volume, index) => {
        const box = boxToLocal(frame, volume.corners, 0, `${unit.id}:${service}-connection-${index}`);
        if (box.minX >= -1) return;
        obstacles.push({ ...box, maxX: Math.min(box.maxX, -1), zMin: volume.zMin, zMax: volume.zMax });
        behindCollar.add(box.id!);
      });
    }
    // A system whose unit and terminals are in different rooms may pass through the interior walls between
    // them, each crossing priced (a sleeve; a fire damper where the policy puts one). A one-room system never.
    const unitRoom = roomIdOf(unit, rooms);
    const spansRooms = rooms.length > 0 && free.some((element) => roomIdOf(element, rooms) !== unitRoom);
    for (const lane of listNetworkPipeLanes([...baseScene])) {
      for (const segment of lane.segments) {
        obstacles.push({
          ...boxToLocal(frame, [segment.a, segment.b], lane.radiusMm, lane.elementId),
          zMin: Math.min(segment.a.z, segment.b.z) - lane.radiusMm, zMax: Math.max(segment.a.z, segment.b.z) + lane.radiusMm,
        });
      }
    }
    // The spigot sides the tree router may choose from: a symmetric face's sides with room in front (the
    // placed side otherwise).
    for (const terminal of terminals) terminal.variants = spigotVariants(frame, terminal, settings.autoChooseSpigotSide, obstacles);
    // The room a crossover has: the soffit over it, and the void's floor (the building's ceiling where it is drawn,
    // else the tops of the service's terminals' boxes).
    const terminalTops = terminals.map((terminal) => terminalBoxOf(terminal.element)?.bounds.maxZ).filter((z): z is number => z !== undefined);
    const voidFloor = getActiveRoutingBuilding()?.voidBottomMm ?? (terminalTops.length ? Math.max(...terminalTops) : null);
    const crossovers = settings.autoDuctCrossovers && mergedDucts.length
      ? { soffitZ: resolveSoffitZ(settings), floorZ: voidFloor, insulationMm: insulation, ducts: mergedDucts } : null;
    const ctx: ServiceCtx = {
      service, unitId: unit.id, frame, port, bottomZ, terminals, airflowM3h: total, baseScene, settings, obstacles, maxHeightMm, behindCollar,
      ...(crossovers ? { crossovers } : {}),
      ...(walls.length ? { walls } : {}),
      ...(rooms.length ? { rooms } : {}),
      ...(spansRooms ? { crossing: wallCrossingRule(rooms, settings) } : {}),
      ...(reachBehind ? { reachBehind } : {}),
      construction: settings.defaultConstruction, ids,
    };
    contextInspector?.(ctx);
    // A flow no trunk the void takes carries within the trunk velocity (a large unit): the main off the collar runs
    // faster until its first take-offs, said once.
    const voidSizing = new SizingModel(ctx, shape === 'optimal' ? 'rect' : shape, airflow);
    const overCap = voidSizing.trunkOverCap(total);
    // No duct at all in this void (under the shallowest rectangle, or the smallest round size): no design can be had
    // either, and the search would only blame something else (a 200 mm void left 21 mm: "too much air through each
    // terminal"). A round system, by the same rule as a rectangular one: stopped only where even the largest round
    // size the void takes would carry the air over half as fast again as the limit (within that it is searched as
    // before, its main off the collar faster, or a single terminal's branch as it comes).
    const takesNone = !overCap && !voidSizing.voidTakesTrunk(total);
    const roundOverCap = shape === 'round' ? voidSizing.roundOverCap(total) : null;
    const roundStop = roundOverCap && roundOverCap.velocityMs > roundOverCap.capMs * VOID_STOP_RATIO ? roundOverCap : null;
    // Far faster than that (the deepest duct that fits over half as fast again as the limit): no design is to be had,
    // so none is searched for. The service says so at once, with the level its soffit needs (the user's open space,
    // 19 November: a 150 mm void under a 15 TR rooftop unit, its main at 36.7 m/s, searched 87 s to "no branch
    // reaches"). The unit's other service waits for the void too: the unit is designed whole.
    if (takesNone || roundStop || (overCap && overCap.velocityMs > overCap.capMs * VOID_STOP_RATIO)) {
      const shortfall = serviceShortfall(ctx, shape, total, overCap ?? roundStop, { bottomZ, insulationMm: insulation, atTerminals: Boolean(made) });
      serviceResult.voidShortfall = shortfall;
      serviceResult.issues.push({ code: 'DU_AUTO_NO_LAYOUT', severity: 'error', service, message: voidShortfallMessage(shortfall, settings) });
      result.staticServices.push(serviceResult);
      voidStopped = service;
      // (The progress bar: none of the work this unit's model expects was done.)
      cutWork();
      continue;
    }
    if (overCap) {
      serviceResult.issues.push({
        code: 'DU_AUTO_TRUNK_VELOCITY', severity: 'warning', service,
        message: `No duct the ${Math.round(ctx.maxHeightMm)} mm void takes carries ${Math.round(total)} m³/h within ${overCap.capMs} m/s: the main off the collar runs at up to ${overCap.velocityMs.toFixed(1)} m/s (${legLabel(overCap.section)}) until its first take-offs. A deeper void, or a noise criterion that allows faster mains, keeps it within.`,
      });
    }
    // Candidate trees: the v1 layouts (plenum, trunks), then sized exactly and verified.
    const candidates: Candidate[] = [];
    // More terminals than the tree router takes: a large service, laid by its zoned designs (below).
    const large = terminals.length > GROUPED_MAX_TERMINALS;
    // Nearby terminals share a branch (the user, 2 December 2026): every service of two or more has its whole layout
    // searched (below: a main with branches, each terminal on one by its own flexible runout, a short rigid stub, or the
    // branch's end), wherever a constant-friction basis sizes it. It takes seconds, and that time is kept for it: the
    // tree router and the zoned designs stop that much before the unit's limit.
    const searchWhole = terminals.length >= 2 && Boolean(bases[service]) && request.layout !== 'plenum';
    const routersDeadline = searchWhole ? designDeadline - Math.min(WHOLE_LAYOUT_RESERVE_MS, settings.autoTimeBudgetMs * 0.1) : designDeadline;
    if (request.layout !== 'trunk') {
      const plenum = plenumCandidate(ctx);
      if (plenum) candidates.push(plenum);
    }
    if (request.layout !== 'plenum') {
      // Take-offs moved to the edge of an obstacle in their stub's way add options; the take-offs at their
      // terminals stay among them. The stub check is a heuristic: a station it calls blocked can still be built
      // from, and every option is sized and verified before one is chosen.
      // (Ticked between the four sets: the progress bar's points in what can be the longest part of a design.)
      // A large service: none here. Its zoned designs (below) lay it, and its plain trunks are made only where those
      // leave nothing clean: a set costs seconds for dozens of terminals (8 of the 34 s of the user's 36 diffusers of
      // 19 November, and their sizing more), and its trunks' take-offs are what the zones lay out better. (The other
      // three sets were left out for it on 18 November: 22 of them, 31 s, none sized.)
      if (!large) {
        // (Each set only within the unit's time: past it, the sets made so far are what the search has.)
        const inTime = () => {
          if (Date.now() <= designDeadline) return true;
          timeLimited = true;
          return false;
        };
        const trunks = trunkCandidates(ctx);
        tickService(service, SERVICE_CANDIDATES_SHARE * 0.25, `${service} trunks`);
        const moved = [...trunks, ...(inTime() ? facingTrunkCandidates(ctx) : [])];
        tickService(service, SERVICE_CANDIDATES_SHARE * 0.5, `${service} facing trunks`);
        const atTerminalsCtx: ServiceCtx = { ...ctx, tapStations: 'at-terminals' };
        const trunksAtTerminals = inTime() ? trunkCandidates(atTerminalsCtx) : [];
        tickService(service, SERVICE_CANDIDATES_SHARE * 0.75, `${service} trunks at terminals`);
        const atTerminals = [...trunksAtTerminals, ...(inTime() ? facingTrunkCandidates(atTerminalsCtx) : [])];
        const keys = new Set(moved.map(candidateGeometryKey));
        candidates.push(...moved, ...atTerminals.filter((candidate) => !keys.has(candidateGeometryKey(candidate))));
      }
    }
    tickService(service, SERVICE_CANDIDATES_SHARE, `${service} candidates`);
    // The obstacle-aware router can find routes that the legacy rectangular
    // layouts cannot seed (including round mains in a shallow ceiling void).
    if (!candidates.length && request.layout === 'plenum') {
      serviceResult.issues.push({ code: 'DU_AUTO_NO_LAYOUT', severity: 'error', service,
        message: 'No plenum layout fits these terminals (at most four, two per face, within about 4 m); try Trunk.' });
      result.staticServices.push(serviceResult);
      continue;
    }
    // The candidates as designs (seeds), ticked from `from` to `to` of the service.
    const seedsOf = (list: readonly Candidate[], from: number, to: number): ServiceDesign[] => {
      const out: ServiceDesign[] = [];
      for (const [index, candidate] of list.entries()) {
        tickService(service, from + (to - from) * (index / list.length), `${service} seed`);
        // (Not its tee's note: sized again, each split is made afresh, and a tee says so where it is one.)
        const design = designFromRuns(candidate.terminals ? { ...ctx, terminals: candidate.terminals } : ctx, candidate.runs, AUTO_DUCT_LAYOUT_LABELS[candidate.layout], exitLengthMm(port), 0,
          candidate.notes.filter((note) => note.code !== 'DU_AUTO_BULLHEAD'));
        if (!design) continue;
        design.kind = candidate.layout;
        if (candidate.penalty) design.pressurePenaltyPa = fanOutletSystemEffectPa(port, total);
        out.push(design);
      }
      return out;
    };
    const seeds = seedsOf(candidates, SERVICE_CANDIDATES_SHARE, SERVICE_SEEDS_SHARE);
    tickService(service, SERVICE_SEEDS_SHARE, `${service} seeds`);
    // The tree router's own trees, at two prices of fan pressure (the sizing then prices it exactly).
    // Optimal routes with each shape's catalogue too, so it never does worse than either alone.
    const routers: Array<{ shape: 'rect' | 'round' | 'rectangular'; model: SizingModel; graph: ReturnType<typeof buildRoutingGraph>; turnOutletMm: number }> = [];
    // Past the exact limit the terminals are routed in groups (exact within each, not over every tree).
    const groups = terminals.length > settings.autoExactTerminals ? groupTerminals(terminals, ROUTER_GROUP_SIZE) : undefined;
    if (groups) { grouped = true; exact = false; }
    if (request.layout !== 'plenum' && terminals.length <= GROUPED_MAX_TERMINALS) {
      const routerStarted = Date.now();
      // Rectangular throughout: the rectangular-main router's trees first (their layouts take branches well), then
      // its own; every tree sized rectangular.
      for (const routeShape of shape === 'optimal' ? (['rect', 'round'] as const) : shape === 'rectangular' ? (['rect', 'rectangular'] as const) : [shape]) {
        const model = new SizingModel(ctx, routeShape, airflow);
        // The straight off the collar must hold the connector, the collar transition and a take-off window.
        const collar: DuctLeg = { widthMm: port.widthMm, heightMm: port.heightMm };
        const connector = settings.flexibleConnectorAtUnit ? settings.connectorFabricMm + 2 * settings.connectorMetalMm : 0;
        const trunkOptions = model.trunkOptions(total);
        const transitions = trunkOptions.map((leg) => model.collarTransitionLengthMm(collar, leg).lengthMm);
        const minOutletMm = connector + (transitions.length ? Math.min(...transitions) : 0) + 300;
        // Turning at the root's end also needs the elbow's setback past the transition.
        const turnOutletMm = connector + (trunkOptions.length
          ? Math.min(...trunkOptions.map((leg, index) => transitions[index]! + model.elbowSetbackMm(leg) + settings.elbowNeckMm)) : 0) + 50;
        routers.push({ shape: routeShape, model, graph: buildRoutingGraph(ctx, model, exitLengthMm(port), minOutletMm, turnOutletMm), turnOutletMm });
      }
      routerMs += Date.now() - routerStarted;
    } else {
      exact = false;
    }
    // One routing round: every router at both prices of pressure, with what earlier rounds forbade.
    const cutsByRouter = new Map(routers.map((router) => [router.shape, emptyCuts()]));
    // Per router and price: the last solve's layers, reused where a round's cuts leave them unchanged.
    const memos = new Map<string, LayerMemo>();
    // One routing round: every router at the given prices of fan pressure (× the life-cycle price), with
    // what earlier rounds forbade.
    const routeRound = (factors: readonly number[], only: ReadonlySet<'rect' | 'round' | 'rectangular'>, deadline: number): ServiceDesign[] => {
      const routerStarted = Date.now();
      const out: ServiceDesign[] = [];
      for (const router of routers) {
        if (!only.has(router.shape)) continue;
        for (const factor of factors) {
          // No call starts past the unit's time (a call's own repair rounds stop there too: routeTrees).
          if (Date.now() > deadline) { timeLimited = true; continue; }
          const memoKey = `${router.shape}:${factor}`;
          if (!memos.has(memoKey) && layerMemoWorthKeeping(router.graph, terminals.length, groups)) memos.set(memoKey, newLayerMemo());
          const routeOptions = {
            lambda: factor * router.model.pricePerPa, label: AUTO_DUCT_LAYOUT_LABELS.tree, fanOutletMm: exitLengthMm(port),
            shortOutletPenaltyPa: fanOutletSystemEffectPa(port, total), maxTerminals: settings.autoExactTerminals,
            rootTurnMinMm: router.turnOutletMm, cuts: cutsByRouter.get(router.shape)!, ...(memos.has(memoKey) ? { memo: memos.get(memoKey)! } : {}), ...(groups ? { groups } : {}),
            // Conflict repairs are bounded by their count; the unit's time budget is only the safety net.
            deadline,
          };
          // The unit's other design asked this very question already: its answer (routeCallShare.ts); else solved, and
          // kept for it where no repair round was cut by the clock.
          const callKey = routeCalls ? routeCallKey(ctx, router.model, airflow, routeOptions, undefined) : null;
          const shared = callKey ? reuseRouteCall(routeCalls!, callKey, router.graph, ctx) : undefined;
          const solution = shared !== undefined ? shared : routeTrees(ctx, router.model, router.graph, routeOptions);
          if (callKey && shared === undefined && Date.now() <= deadline) storeRouteCall(routeCalls!, callKey, router.graph, ctx, solution);
          routingInspector?.({ ctx, shape: router.shape, factor, graph: router.graph, solution, ms: solution ? Math.round(solution.seconds * 1000) : -1 });
          if (solution) out.push(...solution.designs.map((design) => ({ ...design, router: router.shape })));
        }
      }
      routerMs += Date.now() - routerStarted;
      return out;
    };
    // Size, build and verify: Optimal with the mixed catalogue and each shape's own, keeping every verified option.
    let options: ServiceOption[] = [];
    const failures: TreeFailure[] = [];
    // (`onShape`: the progress bar, told the share of the catalogues sized as each is done.)
    const sizeTrees = (designs: readonly ServiceDesign[], shapes: readonly ShapeMode[], onShape?: (done: number) => void): { options: ServiceOption[]; failures: TreeFailure[]; failuresByShape: Map<ShapeMode, TreeFailure[]> } => {
      const sizingStarted = Date.now();
      const round = { options: [] as ServiceOption[], failures: [] as TreeFailure[], failuresByShape: new Map<ShapeMode, TreeFailure[]>() };
      for (const [shapeIndex, sizeShape] of shapes.entries()) {
        // Each pure-shape pass must keep the pool that its standalone mode
        // searches. The verifier intentionally stops after a few clean trees;
        // trees from the other router must not crowd those options out.
        const shaped = shape === 'optimal' && sizeShape !== 'optimal'
          ? designs.filter((design) => design.source === 'seed' || design.router === sizeShape)
          : designs;
        // Rectangular throughout: every terminal on its rectangular branch, except one too close beside a duct for
        // one, which the rectangular router alone takes off on a round collar (an all-flex stub). No other tree with
        // a stub is sized in that shape.
        const pool = sizeShape === 'rectangular'
          ? shaped.filter((design) => design.router === 'rectangular' || !allRuns(design.root).some((run) => run.allFlex)) : shaped;
        const optimised = optimiseService(ctx, pool, sizeShape, airflow, result.maxEspPa ?? 150, !large);
        trees += optimised.frontiers;
        realised += optimised.realised;
        round.options.push(...optimised.options.map(withDesignedTurns));
        round.failures.push(...optimised.failures);
        round.failuresByShape.set(sizeShape, optimised.failures);
        onShape?.((shapeIndex + 1) / shapes.length);
      }
      sizingMs += Date.now() - sizingStarted;
      options.push(...round.options);
      failures.push(...round.failures);
      return round;
    };
    // Retain each pure catalogue's own bounded search before mixed sizing.
    // Its cuts and repair eligibility use its own node IDs and failures.
    // Every step is bounded by counts (rounds, repairs); the unit's time
    // budget is only a safety net (reported as time-limited), so which designs
    // are compared never depends on how fast the computer is.
    const allShapes: readonly ShapeMode[] = shape === 'optimal' ? ['optimal', 'rect', 'round'] : [shape];
    const firstTrees: ServiceDesign[] = [];
    const searchedTrees: ServiceDesign[] = [];
    const routerCost = (design: ServiceDesign | undefined) => design?.modelCost ?? Number.POSITIVE_INFINITY;
    for (const router of routers) {
      const deadline = routersDeadline;
      const only = new Set([router.shape]);
      const initial = routeRound([1], only, deadline);
      if (!initial.length && Date.now() > deadline) timeLimited = true;
      firstTrees.push(...initial);
      searchedTrees.push(...initial);
      // (Every tree of a system rectangular throughout is sized rectangular, whichever router laid it.)
      const sizeShape: ShapeMode = shape === 'rectangular' ? 'rectangular' : router.shape;
      let round = sizeTrees([...seeds, ...initial], [sizeShape]);
      for (let pass = 1; pass <= FEASIBILITY_ROUNDS; pass += 1) {
        const own = (option: ServiceOption) => option.source === 'steiner' && option.design?.router === router.shape && option.shape === sizeShape;
        const bestClean = Math.min(...options.filter((option) => own(option) && option.errors === 0).map((option) => routerCost(option.design)));
        const failedOptions = round.options.filter((option) => own(option) && option.errors > 0);
        const failedTrees = (round.failuresByShape.get(sizeShape) ?? []).filter((failure) => failure.design.router === router.shape);
        const bestFailed = Math.min(...failedTrees.map((failure) => routerCost(failure.design)), ...failedOptions.map((option) => routerCost(option.design)));
        if (!(bestFailed < bestClean - 1e-6)) break;
        if (Date.now() > deadline) { timeLimited = true; break; }
        const cuts = cutsByRouter.get(router.shape)!;
        const learnt = cutsFromFailures(failedTrees, cuts) + cutsFromErrors(failedOptions, cuts, ctx);
        if (!learnt) break;
        feasibilityRounds += 1;
        cutsLearnt += learnt;
        const routed = routeRound([1], only, deadline);
        if (!routed.length) { if (Date.now() > deadline) timeLimited = true; break; }
        searchedTrees.push(...routed);
        round = sizeTrees(routed, [sizeShape]);
      }
      // The pressure-price variants: always (they used to run only when the
      // session had taken under a quarter of the budget, which a slower
      // computer did not, so the same drawing could get another design).
      if (Date.now() < deadline) {
        const varied = routeRound([0.5, 2], only, deadline);
        searchedTrees.push(...varied);
        if (varied.length) sizeTrees(varied, [sizeShape]);
      } else {
        timeLimited = true;
      }
      tickService(service, SERVICE_SEEDS_SHARE + SERVICE_ROUTERS_SHARE * (routers.indexOf(router) + 1) / routers.length, `${service} ${router.shape} router`);
    }
    if (routers.length && !firstTrees.length) exact = false;
    if (!routers.length) sizeTrees(seeds, allShapes);
    else if (shape === 'optimal') sizeTrees([...seeds, ...searchedTrees], ['optimal']);
    // Past the tree router's limit, or where its search found nothing clean: zoned designs (mains with zones off
    // them, each zone's tree the router's; zonedDesign.ts), sized and verified like any other.
    let zonedReasons: string[] = [];
    let zonedCulprits: NonNullable<ReturnType<typeof zonedDesigns>['culprits']> = [];
    if (request.layout !== 'plenum' && (large || !options.some((option) => option.errors === 0))) {
      const before = { options: options.length, failures: failures.length };
      // (A large service's zones are most of its time: the bar hears each as it is laid, then each feasibility round.)
      const zonesTo = SERVICE_SEEDS_SHARE + SERVICE_ROUTERS_SHARE * ZONES_OF_ROUTERS_SHARE;
      const roundsTo = SERVICE_SEEDS_SHARE + SERVICE_ROUTERS_SHARE;
      const zoned = zonedDesigns(ctx, {
        shapes: shape === 'optimal' ? ['rect'] : shape === 'rectangular' ? ['rectangular'] : [shape],
        unitAirflowM3h: airflow, zoneSize: settings.autoExactTerminals, fanOutletMm: exitLengthMm(port),
        shortOutletPenaltyPa: fanOutletSystemEffectPa(port, total), espBudgetPa: result.maxEspPa ?? 150, deadline: routersDeadline,
        // (The unit's router answers: a zone asked again in its other design is answered as before.)
        ...(routeCalls ? { routeCalls } : {}),
        ...(large ? { onProgress: (done: number) => tickService(service, SERVICE_SEEDS_SHARE + (zonesTo - SERVICE_SEEDS_SHARE) * done, `${service} zones`) } : {}),
      });
      routerMs += zoned.routerMs;
      if (large) {
        zonedReasons = zoned.reasons;
        zonedCulprits = zoned.culprits ?? [];
      }
      if (zoned.designs.length) {
        // Their feasibility loop: each failure traced to its zone, that zone routed again round it (zonedDesign.ts),
        // until one is clean (a large service's: but for what withZonedTolerances keeps as warnings).
        // (In the rest of its routers' share: its first sizing (each catalogue as it is done) half, its feasibility
        // rounds the other half.)
        const sized = (from: number, to: number) => (large
          ? (done: number) => tickService(service, zonesTo + (roundsTo - zonesTo) * (from + (to - from) * done), `${service} zones sized`) : undefined);
        let current = zoned.designs;
        let round = sizeTrees(current, allShapes, sized(0, 0.5));
        for (let pass = 1; pass <= ZONED_ROUNDS; pass += 1) {
          const settled = round.options.some((option) => option.issues.every((issue) => issue.severity !== 'error'
            || (large && (issue.code === 'DU_AUTO_DOUBLE_BACK' || issue.code === 'DU_TERMINAL_APPROACH'))));
          if (settled || Date.now() > routersDeadline) break;
          const next = learnZonedDesigns(current, round.failures, round.options);
          if (!next.length) break;
          feasibilityRounds += 1;
          current = next;
          round = sizeTrees(current, allShapes, sized(0.5 + (0.5 * (pass - 1)) / ZONED_ROUNDS, 0.5 + (0.5 * pass) / ZONED_ROUNDS));
        }
        if (!large) {
          // A small service's fallback: kept only where it is clean as built. Otherwise the service stands as its
          // search left it (its options, and its reasons why nothing is clean, unchanged).
          options = [...options.slice(0, before.options), ...options.slice(before.options).filter((option) => option.errors === 0)];
          failures.length = before.failures;
        }
        if (large || options.length > before.options) exact = false;
      }
      tickService(service, SERVICE_SEEDS_SHARE + SERVICE_ROUTERS_SHARE, `${service} zones`);
      // A large service its zones left with nothing clean (but what withZonedTolerances keeps as warnings): its plain
      // trunks after all, sized and verified beside the zones' designs.
      const tolerable = (option: ServiceOption) => option.issues.every((issue) => issue.severity !== 'error'
        || issue.code === 'DU_AUTO_DOUBLE_BACK' || issue.code === 'DU_TERMINAL_APPROACH');
      if (large && !options.some(tolerable)) {
        const fallback = seedsOf(trunkCandidates(ctx), SERVICE_SEEDS_SHARE + SERVICE_ROUTERS_SHARE, SERVICE_SEEDS_SHARE + SERVICE_ROUTERS_SHARE);
        if (fallback.length) sizeTrees(fallback, allShapes);
      }
    }
    if (shape !== 'round' && shape !== 'rectangular' && candidates.length) {
      // The reference: the v1 layout as it sizes it (equal friction, a rectangular main with round branches). A
      // verified option like any other, so the optimiser's choice is never worse than it.
      const best = candidates.map((candidate) => score(ctx, candidate)).sort((a, b) => a.errors - b.errors || a.cost - b.cost)[0]!;
      const verified = verifyRuns(ctx, best.candidate.runs, best.candidate.notes, best.candidate.terminalUpdates);
      options = [...options, {
        key: `v1:${best.candidate.layout}`, label: `${AUTO_DUCT_LAYOUT_LABELS[best.candidate.layout]} (equal friction)`, source: 'v1', shape: 'rect',
        runs: best.candidate.runs, plans: verified.plans, terminalRuns: best.candidate.terminalRuns, trunkSections: best.candidate.trunkSections,
        pressure: verified.pressure, espPa: verified.pressure.indexPa,
        cost: priceDuctPlans(verified.plans, settings, verified.hangers, verified.straps, verified.filterPanels), errors: best.errors, warnings: best.warnings, issues: best.issues,
        modelCost: 0, modelPressurePa: verified.pressure.indexPa, exact: false, terminalUpdates: best.candidate.terminalUpdates ?? [],
      }];
    }
    // Constant friction: every verified route sized again at the designer's basis, and verified again; the cheapest
    // few also at each trunk height that fits the void (the economical one kept).
    const basis = bases[service];
    if (basis) {
      const cheapest = new Set([...options].sort((a, b) => a.errors - b.errors || a.cost.total - b.cost.total).slice(0, TRUNK_HEIGHT_OPTIONS));
      options = options.map((option) => withDesignedTurns(constantFrictionOption(ctx, option, basis, airflows, cheapest.has(option))));
    }
    // The designs to be offered with their sideways steps made at an angle (45°, else 60° or 30°), sized again.
    const offered = new Set(shortlist(options, result.pricePerPa, 5));
    options = options.map((option) => (offered.has(option) ? angledOffsetOption(ctx, option, basis, airflows) : option));
    // Doubling back is kept only where no design does without it: then it is buildable, and said as a warning.
    options = withUnavoidableDoublingBack(large ? withZonedTolerances(options) : options);
    // The whole layout searched at once (every service of two or more: nearby terminals share a branch), offered only
    // where it beats what that leaves (layoutChoice.ts: no fault of the layout's, and cheaper over its life, or for a
    // large service in the place of one with faults; or fewer faults than that one's, none of a kind more, and cheaper);
    // else that stands as it is. One refused only for its fan pressure while the return is still to be laid stands beside
    // it: the whole design, both services against the unit's fan, chooses (pickAutoDuctDesigns). It always has its turn:
    // where the unit's time is spent (the routers stop short of it, but sizing what they found can take the rest), its
    // own allowance, as the tidy pass has (WHOLE_LAYOUT_TIME_MS). Where it stands in for the tree router (a service of
    // GROUPED_MAX_TERMINALS or fewer), it hangs the diffusers as that does: rectangular throughout, by the project's
    // branch ends (routerTakeOffs).
    if (searchWhole && basis) {
      // (The return still to be laid on the same fan: what the fan has left for the supply is not known yet.)
      const returnToCome = service === 'supply' && request.services.return && requested.some((element) => readDuctTerminalSpec(element)?.service === 'return');
      const laidPa = work.reduce((sum, entry) => sum + (shortlist(entry.options, result.pricePerPa, 1)[0]?.espPa ?? 0), 0);
      const fanLeftPa = result.maxEspPa === null ? Infinity : returnToCome ? null : result.maxEspPa - (result.outsideEspPa ?? 0) - laidPa;
      const searched = searchedLayoutOptions(ctx, shape, basis, airflows, {
        unitAirflowM3h: airflow, budgetPa: result.maxEspPa ?? 150, pricePerPa: result.pricePerPa, fanOutletMm: exitLengthMm(port),
        shortOutletPenaltyPa: fanOutletSystemEffectPa(port, total),
        deadline: Math.max(designDeadline, Date.now() + Math.min(WHOLE_LAYOUT_TIME_MS, settings.autoTimeBudgetMs / 3)),
        mayStand: standInRule(ctx, shortlist(options, result.pricePerPa, 1)[0] ?? null, result.pricePerPa, fanLeftPa, !large), fewer: request.searchFewerFaults !== false,
        routerTakeOffs: !large,
        onProgress: (done) => tickService(service, WHOLE_LAYOUT_FROM + (1 - WHOLE_LAYOUT_FROM) * done, `${service} whole layout`),
      });
      if (searched.standing.length) {
        options = [...searched.standing, ...searched.fanOnly];
        const whole = searched.standing.every((option) => option.issues.some((issue) => issue.code === 'DU_AUTO_LAYOUT'));
        if (whole && returnToCome && shape === 'rectangular' && serviceTerminals.return > GROUPED_MAX_TERMINALS) widenWorkRange(LAID_WHOLE_FIRST_SHARE);
      } else if (searched.fanOnly.length) {
        options = [...options, ...searched.fanOnly];
      }
    }
    // Nothing clean: why, from what failed most often across the trees tried.
    if (options.length && Math.min(...options.map((option) => option.errors)) > 0) {
      // No tree at all: first, whether something in front of the collar is why.
      const blocked = routers.length && !firstTrees.length ? explainBlockedCollar(ctx, routers[0]!.model) : null;
      serviceResult.issues.push(...(blocked ? [blocked] : []), ...explainNoCleanDesign(ctx, failures, options).slice(0, blocked ? 1 : 2));
    }
    // (Tests see the options, and why trees failed, before the shortlist: none at all included.)
    optionsInspector?.(ctx, options, failures);
    if (!options.length) {
      // Never a bare "no layout": why, the most actionable cause first; and where a duct is in the way at this level,
      // why no crossover fits past it ("the void is 450 mm at the crossing; the two ducts need 620").
      const why = explainNoLayout(ctx, routers.map((router) => router.graph), failures);
      const crossingWhy = noCrossoverReason(ctx);
      // A search its time allowed stopped says so: with more time it may yet find a layout (Put it right allows it).
      const outOfTime = timeLimited || zonedReasons.some((reason) => /time allowed ran out$/i.test(reason));
      const stopped: AutoDuctIssue[] = outOfTime ? [{
        code: 'DU_AUTO_WHY', severity: 'warning', service,
        message: `The time allowed ran out (${Math.round(settings.autoTimeBudgetMs / 1000)} s a unit) before the search found a layout. Allow it more time (Route defaults, Time per unit).`,
      }] : [];
      serviceResult.issues.push(...stopped, ...why.issues, {
        code: 'DU_AUTO_NO_LAYOUT', severity: 'error', service, message: noLayoutMessage(shape, why.reason, zonedReasons, crossingWhy),
      });
      const named = (list: readonly string[]) => [...new Set(list)];
      serviceResult.unreached = {
        behind: why.terminals.behind, overloaded: why.terminals.overloaded,
        stranded: named([...why.terminals.stranded, ...zonedCulprits.filter((entry) => entry.why === 'stranded').map((entry) => entry.terminalId)]),
        underMain: named(zonedCulprits.filter((entry) => entry.why === 'under-main').map((entry) => entry.terminalId)),
      };
      // Its main over the trunk velocity in this void (if under half as fast again: searched, and nothing found): the
      // card offers the soffit the main needs, as it does where the void stops the search at once (a raise that left
      // the void short again, its terminals seated higher once it was up, had no button left: the user's room).
      if (overCap) serviceResult.voidShortfall = serviceShortfall(ctx, shape, total, overCap, { bottomZ, insulationMm: insulation, atTerminals: Boolean(made) });
      result.staticServices.push(serviceResult);
      continue;
    }
    // The best design tidied: a terminal it reaches badly fed again from the nearest duct (optimizer/designTidy.ts).
    options = withTidiedBest(ctx, options, basis, airflows, result.pricePerPa);
    // A plain trunk (one take-off for each terminal) kept because nothing better could be built: said so, and why (the
    // user's room of 1 December 2026, laid that way while its diffusers stood in columns).
    if (routers.length && !options.some((option) => option.source === 'steiner' && option.errors === 0)) {
      const why = `The optimised tree search found no tree it could build${groups ? ` (${terminals.length} terminals, routed in groups: its exact search takes ${settings.autoExactTerminals})` : ''}${searchWhole && basis ? ', and no layout with shared branches came out cheaper' : ''}.`;
      options = options.map((option) => (option.design?.kind?.startsWith('trunk-') || option.source === 'v1'
        ? { ...option, issues: [...option.issues, { code: 'DU_AUTO_PLAIN_TRUNK', severity: 'info' as const, service, message: `Plain trunk: one take-off for each terminal. ${why}` }] }
        : option));
    }
    work.push({ ctx, base: serviceResult, options, terminals });
    const bestOption = shortlist(options, result.pricePerPa, 1)[0];
    if (bestOption) context.push(...bestOption.runs);
    result.removeIds.push(...removeIds);
  }

  tickWork(1 - DESIGNS_SHARE, 'services');
  if (!work.length && !result.staticServices.length) {
    result.issues.push({ code: 'DU_AUTO_NO_LAYOUT', severity: 'error', message: 'No terminals to serve: dedicate supply or return terminals to this unit (its air system), or select them with it.' });
  }
  result.baseIssues = [...result.issues];
  // Whole designs: every combination of the services' shortlisted options, re-checked for clashes between them.
  let combos: ServiceOption[][] = [[]];
  for (const entry of work) combos = combos.flatMap((prefix) => shortlist(entry.options, result.pricePerPa, 5).map((option) => [...prefix, option]));
  if (!work.length) combos = [];
  const contextIds = new Set(context.map((run) => run.id));
  result.designs = combos.map((parts, index) => {
    const services = parts.map((option, k) => serviceResultFor(work[k]!, option));
    const runs = parts.flatMap((option) => option.runs);
    const terminalUpdates = parts.flatMap((option) => option.terminalUpdates);
    let errors = parts.reduce((sum, option) => sum + option.errors, 0);
    // A later service was checked against the earlier one's best option; another pairing is checked here, as it would
    // be applied: a duct of one through a duct of the other is an error of the design, said where and which.
    if (parts.length > 1 && parts.slice(0, -1).some((option) => option.runs.some((run) => !contextIds.has(run.id)))) {
      const ids = parts.map((option) => new Set(option.runs.map((run) => run.id)));
      const all = [...withReplaced(scene.filter((element) => !removed.has(element.id)), terminalUpdates), ...runs];
      for (const clash of findDuctClashes(all, settings, listNetworkPipeLanes(all))) {
        const a = ids.findIndex((set) => set.has(clash.ductId));
        const b = ids.findIndex((set) => set.has(clash.otherId));
        if (a < 0 || b < 0 || a === b) continue;
        errors += 1;
        const later = Math.max(a, b);
        services[later] = {
          ...services[later]!,
          issues: [...services[later]!.issues, {
            code: 'DU_CLASH', severity: 'error', service: services[later]!.service, runId: clash.ductId, point: { x: clash.point.x, y: clash.point.y },
            message: `${clashMessage(clash)} The ${services[a]!.service} and the ${services[b]!.service} cross at (${Math.round(clash.point.x)}, ${Math.round(clash.point.y)}): one passes under the other, or goes round it.`,
          }],
        };
      }
    }
    const cost = addCosts(parts.map((option) => option.cost));
    // (A return through the ceiling void: its grilles and the void, on the same fan.)
    const requiredEspPa = parts.reduce((sum, option) => sum + option.espPa, 0) + (result.outsideEspPa ?? 0);
    const energyCost = result.pricePerPa * requiredEspPa;
    const modelLifeCycleCost = parts.reduce((sum, option) => sum + option.modelCost + result.pricePerPa * option.modelPressurePa, 0);
    return {
      key: `d${index}`, label: parts.map((option) => option.label).join(' · '), services, runs, terminalUpdates, cost, firstCost: cost.total,
      requiredEspPa, energyCost, lifeCycleCost: cost.total + energyCost, errors, warnings: parts.reduce((sum, option) => sum + option.warnings, 0),
      modelLifeCycleCost,
    };
  });
  if (result.designs.length) {
    result.picks = pickAutoDuctDesigns(result.designs, result.maxEspPa)!;
    const chosen = result.designs[result.picks.lifeCycle]!;
    // The model's gap means something only for the optimiser's own sizes.
    const modelled = !result.sizing && chosen.services.every((service) => service.label && !service.label.endsWith('(equal friction)'));
    result.certificate = {
      exact: exact && !timeLimited, trees, realised, solveMs: Date.now() - started, routerMs, sizingMs, rounds: feasibilityRounds, cuts: cutsLearnt,
      grouped, timeLimited,
      modelGapPct: modelled && chosen.modelLifeCycleCost > 0 ? Math.round(((chosen.lifeCycleCost - chosen.modelLifeCycleCost) / chosen.modelLifeCycleCost) * 1000) / 10 : null,
    };
    return selectAutoDuctDesign(result, result.picks.lifeCycle);
  }
  result.services = [...result.staticServices];
  return result;
}

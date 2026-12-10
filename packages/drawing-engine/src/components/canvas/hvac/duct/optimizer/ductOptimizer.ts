/**
 * One service's optimisation: every candidate tree (the router's and the v1
 * layouts') is sized exactly (sizingDp.ts) into its frontier of first cost
 * against fan pressure; the most promising points are built into runs,
 * planned, clash-checked and re-priced from their plans. Only verified
 * numbers leave this module.
 */
import type { HvacElement } from '../../../../../types';
import { listNetworkPipeLanes } from '../../networkPipeClearance';
import { toLocal, type AutoDuctIssue, type ServiceCtx } from '../ductAutoContext';
import { EMPTY_COST, priceDuctPlans, type DuctCostBreakdown } from '../ductEconomics';
import { planDuctRunSpec, type DuctFabricationPlan } from '../ductFabricationPlanner';
import { crossingAllowed } from '../ductPenetrations';
import { systemPressure, type ServicePressure } from '../ductPressure';
import { doublingBacks } from '../ductRouteShape';
import { getDuctSupportPlan } from '../ductSupports';
import type { DuctSystemSizingReport } from '../ductSystemSizing';
import { filterPanelsServed, terminalDropLookup } from '../ductTerminals';
import { readDuctRunSpec } from '../ductTypes';
import { clashMessage, findDuctClashes } from '../ductVolumes';

import { withReplaced, type RunDesign, type ServiceDesign } from './designTree';
import { realiseDesign, type RealiseFailure } from './realiseDesign';
import { frontierPoints, sizeDesign, type DesignFrontier, type DpGrid, type SizingFailure } from './sizingDp';
import { SizingModel, type ShapeMode } from './sizingModel';

export interface VerifiedRuns {
  plans: DuctFabricationPlan[];
  issues: AutoDuctIssue[];
  errors: number;
  warnings: number;
  pressure: ServicePressure;
  /** Rod hangers and runout straps the support plans place. */
  hangers: number;
  straps: number;
  /** Filter panels in the filter return grilles the runs serve. */
  filterPanels: number;
}

/**
 * Plans, clash checks and the pressure of every terminal path, for runs built
 * for one service. The plans find each run's wall penetrations: through an
 * interior wall of a system spanning rooms they are the planner's to judge
 * (sleeve, fire damper, a straight through the wall); any other crossing is a
 * run through a wall it may not pass (one DU_AUTO_WALL per leg). A terminal
 * whose air goes away from it and comes back (DU_AUTO_DOUBLE_BACK) is an error
 * here: another tree may reach it straight, and the feasibility loop looks for
 * it; where none does, the service keeps it as a warning (ductAutoLayout).
 */
export function verifyRuns(ctx: ServiceCtx, runs: readonly HvacElement[], notes: readonly AutoDuctIssue[] = [], terminalUpdates: readonly HvacElement[] = []): VerifiedRuns {
  const { scene, plans, issues, errors, warnings } = checkRuns(ctx, runs, notes, terminalUpdates);
  const pressure = systemPressure(plans, new Map(ctx.terminals.map((terminal) => [terminal.element.id, terminal.airflowM3h])), ctx.settings, ctx.service,
    terminalDropLookup(scene, ctx.settings));
  let hangers = 0;
  let straps = 0;
  for (const plan of plans) {
    for (const hanger of getDuctSupportPlan(plan, scene, ctx.settings).hangers) {
      if (hanger.kind === 'strap') straps += 1;
      else hangers += 1;
    }
  }
  return { plans, issues, errors, warnings, pressure, hangers, straps, filterPanels: filterPanelsServed(plans, scene) };
}

/**
 * The terminal each doubling-back issue is about (checkRuns), beside the issue rather than on it: the issue stays as
 * results record it. A zoned design whose main turns along a row of terminals reaches them so by design (ductAutoLayout).
 */
export const DOUBLE_BACK_TERMINAL = new WeakMap<AutoDuctIssue, string>();

/**
 * What verifyRuns judges, without the pressures, supports and filters it then adds: the plans and their issues,
 * clashes, doubling back and walls passed through (a zoned design's zones are checked this way, many times over).
 */
export function checkRuns(ctx: ServiceCtx, runs: readonly HvacElement[], notes: readonly AutoDuctIssue[] = [], terminalUpdates: readonly HvacElement[] = []): {
  scene: HvacElement[]; plans: DuctFabricationPlan[]; issues: AutoDuctIssue[]; errors: number; warnings: number;
} {
  // Terminals whose spigot the design turns are checked as they will be.
  const scene = [...withReplaced(ctx.baseScene, terminalUpdates), ...runs];
  const building = { walls: ctx.walls ?? [], rooms: ctx.rooms ?? [] };
  const plans = runs.map((run) => planDuctRunSpec(run.id, readDuctRunSpec(run)!, { settings: ctx.settings, scene, building }));
  const issues: AutoDuctIssue[] = [...notes];
  let errors = notes.filter((issue) => issue.severity === 'error').length;
  let warnings = notes.filter((issue) => issue.severity === 'warning').length;
  // (A packaged unit's own duct entering the building through its outside wall is its connection's, never refused.)
  const disallowed = (plan: DuctFabricationPlan) => new Set(plan.penetrations
    .filter((penetration) => !penetration.unitEntry && !(ctx.crossing && crossingAllowed(penetration))).map((penetration) => penetration.key));
  // A terminal fed from behind (or past) its inlet when the design could have turned that inlet: not a clean design.
  const turnable = new Set(ctx.terminals.filter((terminal) => (terminal.variants?.length ?? 0) > 1 && !terminal.port.vertical).map((terminal) => terminal.element.id));
  for (const plan of plans) {
    const refused = disallowed(plan);
    for (const issue of plan.issues) {
      // A crossing it may not make is reported once, below, not again for its sleeve.
      if (issue.penetrationKey && refused.has(issue.penetrationKey)) continue;
      // (A runout looping round its terminal: never a clean design; the router offers none, a seed may.)
      const severity = (issue.code === 'DU_TERMINAL_APPROACH' && plan.spec.end.kind === 'terminal' && turnable.has(plan.spec.end.terminalId)) || issue.code === 'DU_FLEX_TURN' ? 'error' : issue.severity;
      if (severity === 'error') errors += 1;
      else if (severity === 'warning') warnings += 1;
      else continue;
      issues.push({ code: issue.code, severity, message: issue.message, service: ctx.service, runId: plan.elementId, ...(issue.point ? { point: { x: issue.point.x, y: issue.point.y } } : {}) });
    }
  }
  const newIds = new Set(runs.map((run) => run.id));
  for (const clash of findDuctClashes(scene, ctx.settings, listNetworkPipeLanes(scene))) {
    if (!newIds.has(clash.ductId) && !newIds.has(clash.otherId)) continue;
    errors += 1;
    issues.push({
      code: 'DU_CLASH', severity: 'error', message: clashMessage(clash),
      service: ctx.service, point: { x: clash.point.x, y: clash.point.y }, runId: newIds.has(clash.ductId) ? clash.ductId : clash.otherId,
    });
  }
  // A terminal reached by doubling back: where its duct turns away, on the run it turns away on.
  const labels = new Map(ctx.terminals.map((terminal) => [terminal.element.id, terminal.element.label || 'A terminal']));
  // (An inlet on one side only, not a top collar: why nothing reaches it straight.)
  const oneSided = new Set(ctx.terminals.filter((terminal) => (terminal.variants?.length ?? 0) <= 1 && !terminal.port.vertical).map((terminal) => terminal.element.id));
  // (Behind the collar, of a unit with terminals on more than one side: its duct goes round the unit.)
  const behind = new Set(ctx.reachBehind ? ctx.terminals.filter(({ element }) => toLocal(ctx.frame, {
    x: element.position.x + element.width / 2, y: element.position.y + element.depth / 2,
  }).x < 0).map((terminal) => terminal.element.id) : []);
  for (const found of doublingBacks(runs)) {
    const label = labels.get(found.terminalId);
    if (!label) continue;
    errors += 1;
    const issue: AutoDuctIssue = {
      code: 'DU_AUTO_DOUBLE_BACK', severity: 'error', service: ctx.service, runId: found.atRunId, point: { x: found.at.x, y: found.at.y },
      ...(behind.has(found.terminalId) ? { behindCollar: true } : {}),
      message: behind.has(found.terminalId)
        ? `${label} is behind the ${ctx.service} collar: its duct goes round the unit to reach it (it doubles back ${found.awayMm} mm).`
        : `${label}'s duct goes ${found.awayMm} mm further from it and comes back to reach it (it doubles back)${oneSided.has(found.terminalId) ? ': its inlet does not turn to face the duct.' : '.'}`,
    };
    DOUBLE_BACK_TERMINAL.set(issue, found.terminalId);
    issues.push(issue);
  }
  // A run through a wall it may not pass (the walls are obstacles to the router, not to the layout seeds).
  for (const plan of plans) {
    const refused = disallowed(plan);
    const legs = new Set<number>();
    for (const penetration of plan.penetrations) {
      if (!refused.has(penetration.key) || legs.has(penetration.legIndex)) continue;
      legs.add(penetration.legIndex);
      errors += 1;
      issues.push({
        code: 'DU_AUTO_WALL', severity: 'error', service: ctx.service, point: { x: penetration.point.x, y: penetration.point.y }, runId: plan.elementId,
        message: !ctx.crossing ? 'The duct passes through a wall.'
          : penetration.exterior ? 'The duct passes through an exterior wall.' : 'The duct passes through a wall that does not divide two rooms.',
      });
    }
  }
  return { scene, plans, issues, errors, warnings };
}

export interface ServiceOption {
  key: string;
  /** "Split trunk + branches", "Optimised tree (λ = 1)" … */
  label: string;
  source: ServiceDesign['source'] | 'v1';
  shape: ShapeMode;
  runs: HvacElement[];
  plans: DuctFabricationPlan[];
  terminalRuns: Map<string, string>;
  trunkSections: Array<{ widthMm: number; heightMm: number; diameterMm?: number; airflowM3h: number }>;
  pressure: ServicePressure;
  /** The index path the fan must overcome (verified, Pa). */
  espPa: number;
  cost: DuctCostBreakdown;
  errors: number;
  warnings: number;
  issues: AutoDuctIssue[];
  /** The sizing model's own figures for the point (the certificate compares them). */
  modelCost: number;
  modelPressurePa: number;
  exact: boolean;
  /** The tree it was built from, and which of its runs each built run is (element id → run key). */
  design?: ServiceDesign;
  runKeys?: Map<string, string>;
  /** Terminals whose plenum spigot the design turns to another side: the elements as they will be. */
  terminalUpdates: HvacElement[];
  /** Sized again by constant friction: the sections and what set them. */
  sizingReport?: DuctSystemSizingReport;
}

/** A tree that could not be sized or built: which, where and why (the router learns from these). */
export interface TreeFailure {
  design: ServiceDesign;
  stage: 'sizing' | 'realise';
  failure: SizingFailure | RealiseFailure;
}

export interface ServiceOptimisation {
  options: ServiceOption[];
  frontiers: number;
  realised: number;
  pricePerPa: number;
  failures: TreeFailure[];
}

/** Grid of the frontiers: 0.2 Pa up to 1.5 × the fan's maximum (at least 80 Pa). */
export function frontierGrid(maxEspPa: number | null): DpGrid {
  const stepPa = 0.2;
  return { stepPa, size: Math.ceil((Math.max(80, maxEspPa ?? 100) * 1.5) / stepPa) + 1 };
}

/** The points worth building from a frontier: least life-cycle cost, least first cost and least pressure within the budget. */
export function frontierPicks(frontier: DesignFrontier, pricePerPa: number, budgetPa: number): number[] {
  const points = frontierPoints(frontier.cost).filter((point) => point.index * frontier.grid.stepPa <= budgetPa + 1e-9);
  const usable = points.length ? points : frontierPoints(frontier.cost);
  if (!usable.length) return [];
  const lifeCycle = usable.reduce((best, point) => (point.cost + pricePerPa * point.index * frontier.grid.stepPa
    < best.cost + pricePerPa * best.index * frontier.grid.stepPa ? point : best));
  const cheapest = usable[usable.length - 1]!;
  const quietest = usable[0]!;
  return [...new Set([lifeCycle.index, cheapest.index, quietest.index])];
}

/** Whether a tree ends a run in a split (sized as smooth Ys; as bullhead tees only in the fallback below). */
function hasSplit(design: ServiceDesign): boolean {
  const walk = (run: RunDesign): boolean => run.end.kind === 'split' || run.taps.some((tap) => walk(tap.child))
    || (run.end.kind === 'plenum' && run.end.spigots.some((spigot) => walk(spigot.child)));
  return walk(design.root);
}

/** `work` with the model sizing rectangular splits as bullhead tees (sizing and reading the choices back alike). */
function withBullheads<T>(model: SizingModel, work: () => T): T {
  model.bullheadSplits = true;
  try {
    return work();
  } finally {
    model.bullheadSplits = false;
  }
}

/**
 * What a design laid with bullhead tees says (the fallback): why it is not a smooth Y. Said only where its runs lay one
 * (a round main's split is a wye whichever way it is sized).
 */
function bullheadNotes(ctx: ServiceCtx, runs: readonly HvacElement[]): AutoDuctIssue[] {
  const laid = runs.some((run) => {
    const end = readDuctRunSpec(run)?.end;
    return end?.kind === 'split' && end.style === 'bullhead';
  });
  return laid ? [{
    code: 'DU_AUTO_BULLHEAD', severity: 'info', service: ctx.service,
    message: 'Its splits are bullhead tees: no smooth Y gave a clean design here (its bends need more room than there is). A split\'s card offers the smooth Y and says what it would break.',
  }] : [];
}

/** Whether the fallback with bullhead tees can lay a tree otherwise: not on a round model, whose splits are wyes. */
function teesMayHelp(design: ServiceDesign, model: SizingModel): boolean {
  return model.shape !== 'round' && hasSplit(design);
}

/**
 * One design's sizes as runs, for a caller that sizes them again and only then checks them (constant friction, which
 * plans, checks and prices what it sizes): its life-cycle size, then its cheapest, each built only when it is reached.
 * Neither checked nor priced here, so none is clean (no end of errors, no end of cost) until that is done. What
 * failed is added to `failures`, as optimiseService reports it.
 */
export function* uncheckedSizes(
  ctx: ServiceCtx, design: ServiceDesign, model: SizingModel, budgetPa: number, failures: TreeFailure[],
): Generator<ServiceOption> {
  let built = 0;
  for (const option of sizesOf(ctx, design, model, budgetPa, failures, false)) {
    built += 1;
    yield option;
  }
  // None could be built with smooth Ys: the same tree with bullhead tees (their outlets close to the main), said so.
  if (!built && teesMayHelp(design, model)) yield* sizesOf(ctx, design, model, budgetPa, failures, true);
}

function* sizesOf(
  ctx: ServiceCtx, design: ServiceDesign, model: SizingModel, budgetPa: number, failures: TreeFailure[], bullheads: boolean,
): Generator<ServiceOption> {
  const sized = () => sizeDesign(design, model, frontierGrid(budgetPa), (failure) => failures.push({ design, stage: 'sizing', failure }));
  const frontier = bullheads ? withBullheads(model, sized) : sized();
  if (!frontier) return;
  const picks = frontierPicks(frontier, model.pricePerPa, budgetPa);
  if (!picks.length) return;
  for (const index of new Set([picks[0]!, Math.max(...picks)])) {
    const point = bullheads ? withBullheads(model, () => frontier.reconstruct(index)) : frontier.reconstruct(index);
    if (!point) continue;
    const built = realiseDesign(ctx, model, point, (failure) => failures.push({ design, stage: 'realise', failure }));
    if (!built) continue;
    const notes = bullheads ? bullheadNotes(ctx, built.runs) : [];
    yield {
      key: `${design.label}#${index}`, label: design.label, source: design.source, shape: model.shape,
      runs: built.runs, plans: [], terminalRuns: built.terminalRuns, trunkSections: built.trunkSections,
      pressure: { service: ctx.service, terminals: [], indexTerminalId: null, indexPa: Infinity, throttlePa: {} }, espPa: Infinity,
      cost: { ...EMPTY_COST, total: Infinity }, errors: Infinity, warnings: 0, issues: [...design.notes, ...notes, ...built.notes],
      modelCost: point.modelCost, modelPressurePa: point.modelPressurePa, exact: design.exact ?? false,
      design, runKeys: built.runKeys, terminalUpdates: built.terminalUpdates,
    };
  }
}

/** Trees are built and verified in order of promise until this many verify without an error … */
const CLEAN_WANTED = 3;
/** … or this many have been tried. */
const TREES_TRIED = 12;

/**
 * The order trees are built in: the most promising of each source first (the
 * router's and the layout seeds' — a seed that looks cheap on the model must
 * not crowd out the router's trees), then the rest by promise.
 */
function buildOrder<T extends { frontier: DesignFrontier; best: number }>(sized: readonly T[]): T[] {
  const sorted = [...sized].sort((a, b) => a.best - b.best);
  const leaders = ['steiner', 'seed'].flatMap((source) => sorted.filter((entry) => entry.frontier.design.source === source).slice(0, 1));
  return [...leaders.sort((a, b) => a.best - b.best), ...sorted.filter((entry) => !leaders.includes(entry))];
}

export function optimiseService(
  ctx: ServiceCtx,
  designs: readonly ServiceDesign[],
  shape: ShapeMode,
  unitAirflowM3h: number,
  budgetPa: number,
  /**
   * Whether trees none of which is clean with smooth Ys are built again with bullhead tees: a small service's (a large
   * one's zoned designs keep what they find as warnings, and a split no smooth Y fits is a tee as it is built anyway).
   */
  bullheadFallback = true,
): ServiceOptimisation {
  const model = new SizingModel(ctx, shape, unitAirflowM3h);
  const grid = frontierGrid(budgetPa);
  const failures: TreeFailure[] = [];
  const sizeAll = (list: readonly ServiceDesign[]): Array<{ frontier: DesignFrontier; best: number }> => list.flatMap((design) => {
    const frontier = sizeDesign(design, model, grid, (failure) => failures.push({ design, stage: 'sizing', failure }));
    if (!frontier) return [];
    let best = Number.POSITIVE_INFINITY;
    frontier.cost.forEach((cost, index) => {
      if (index * grid.stepPa <= budgetPa + 1e-9) best = Math.min(best, cost + model.pricePerPa * index * grid.stepPa);
    });
    return [{ frontier, best }];
  });
  const options: ServiceOption[] = [];
  let realised = 0;
  let clean = 0;
  /** The trees built with smooth Ys: the only ones the fallback builds again, with bullhead tees. */
  const builtTrees = new Set<ServiceDesign>();
  /** The trees in order of promise, each built and verified until enough are clean (`bullheads`: the fallback, said so). */
  const buildAll = (entries: Array<{ frontier: DesignFrontier; best: number }>, bullheads: boolean): void => {
    let tried = 0;
    for (const { frontier } of buildOrder(entries)) {
      if (clean >= CLEAN_WANTED || tried >= TREES_TRIED) break;
      tried += 1;
      if (!bullheads) builtTrees.add(frontier.design);
      // The life-cycle pick first. When it fails, the tree's other sizes mostly fail the same way: only the
      // cheapest (its smaller sections take less room) is still tried.
      const picks = frontierPicks(frontier, model.pricePerPa, budgetPa);
      // The cheapest pick is the one at the highest pressure (least first cost).
      const cheapest = Math.max(...picks);
      let leadFailed = false;
      for (const [order, index] of picks.entries()) {
        if (leadFailed && index !== cheapest) continue;
        const point = bullheads ? withBullheads(model, () => frontier.reconstruct(index)) : frontier.reconstruct(index);
        if (!point) continue;
        const built = realiseDesign(ctx, model, point, (failure) => failures.push({ design: frontier.design, stage: 'realise', failure }));
        realised += 1;
        if (!built) { if (order === 0) leadFailed = true; continue; }
        const notes = bullheads ? bullheadNotes(ctx, built.runs) : [];
        const verified = verifyRuns(ctx, built.runs, [...frontier.design.notes, ...notes, ...built.notes], built.terminalUpdates);
        const cost = priceDuctPlans(verified.plans, ctx.settings, verified.hangers, verified.straps, verified.filterPanels);
        cost.total += frontier.design.penalty;
        options.push({
          key: `${frontier.design.label}#${index}`,
          label: frontier.design.label,
          source: frontier.design.source,
          shape,
          runs: built.runs,
          plans: verified.plans,
          terminalRuns: built.terminalRuns,
          trunkSections: built.trunkSections,
          pressure: verified.pressure,
          espPa: verified.pressure.indexPa,
          cost,
          errors: verified.errors,
          warnings: verified.warnings,
          issues: verified.issues,
          modelCost: point.modelCost,
          modelPressurePa: point.modelPressurePa,
          exact: frontier.design.exact ?? false,
          design: frontier.design,
          runKeys: built.runKeys,
          terminalUpdates: built.terminalUpdates,
        });
        if (verified.errors === 0) clean += 1;
        else if (order === 0) leadFailed = true;
      }
    }
  };
  const sized = sizeAll(designs);
  buildAll(sized, false);
  // No tree gave a clean design with smooth Ys: the trees just built that split, sized again with bullhead tees (their
  // outlets close to the main), as Auto route laid them before the smooth Y. A clean one stands in, and says so. Only
  // those trees: the fallback is the same search with the tees the smooth Y replaced, never a wider one (a tree that
  // was not worth building with smooth Ys, such as a return winding round a long duct, is not built with tees either).
  if (clean === 0 && bullheadFallback) {
    const fallback = withBullheads(model, () => sizeAll(designs.filter((design) => builtTrees.has(design) && teesMayHelp(design, model))));
    if (fallback.length) buildAll(fallback, true);
  }
  return { options, frontiers: sized.length, realised, pricePerPa: model.pricePerPa, failures };
}

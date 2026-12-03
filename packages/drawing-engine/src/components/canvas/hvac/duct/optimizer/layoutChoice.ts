/**
 * Whether a searched layout may stand in for today's answer (docs/hvac-route-quality.md, step 2): one with no fault of
 * the layout's, within the fan's pressure, and either cheaper over its life or standing in for one that has such
 * faults; or, in the place of one with faults (the user, 23 November: "allow fewer faults"), one with fewer in all,
 * none of a kind more, no error, and cheaper over its life. Anything else leaves today's options exactly as they were.
 *
 * A layout's faults are counted as the drawing will count them once it is applied, not as the search scores itself:
 *  - every terminal reached by doubling back, whatever a tolerance kept as a warning or counted as a designed turn;
 *  - the checks' other errors and warnings (fed from behind, a runout too long, a step with no straight...);
 *  - the hangers with no seat, and the sections off the rule they are sized by;
 *  - a duct outside the room it serves, which the drawing's checks don't say (layoutBounds.ts).
 * Not what was placed, which no layout changes (a neck too fast, data a maker has not given, a packaged unit's
 * connection going away from a terminal before any layout begins: forcedDoublingBack), nor how a piece is fabricated.
 *
 * And what a searched layout needs once its sections have settled, before it is judged (withStubsAtCollars). PURE.
 */
import type { Point2D } from '../../../../../types';
import type { ServiceCtx } from '../ductAutoContext';
import { windingIssues } from '../ductAutoWinding';
import { priceDuctPlans } from '../ductEconomics';
import { ductRunElementWithSpec } from '../ductFollow';
import { awayAndBack, DOUBLE_BACK_MM, DOUBLE_BACK_PATH_MM, doublingBacks, terminalPaths, type DoublingBack } from '../ductRouteShape';
import { sectionsOffRule } from '../ductRuleBreaks';
import { getDuctSupportPlan } from '../ductSupports';
import { readDuctRunSpec } from '../ductTypes';
import { ductBoxesOf, planCorners } from '../ductVolumes';

import { allRuns, withReplaced, type ServiceDesign } from './designTree';
import { DOUBLE_BACK_TERMINAL, verifyRuns, type ServiceOption, type TreeFailure } from './ductOptimizer';
import { insideOutline, layoutGround } from './layoutBounds';

/** What no layout changes, or that only tells. */
const NOT_THE_LAYOUTS: ReadonlySet<string> = new Set([
  'DU_TERMINAL_VELOCITY', 'DU_MOUTH_APPROX', 'DU_AUTO_VOID', 'DU_AUTO_CONNECTED', 'DU_AUTO_AIRFLOW', 'DU_TEE_LONG', 'DU_INTERMEDIATE_REINF',
]);
/** Counted from the runs themselves (a design's own issues may have been tolerated, or dropped). */
const COUNTED_APART: ReadonlySet<string> = new Set(['DU_AUTO_DOUBLE_BACK', 'DU_AUTO_WINDING', 'DU_SIZE_CAPPED']);

/**
 * The terminals every layout of the service doubles back to: a packaged unit's connection, which every run off it
 * starts with (DuctAirPort.lead), alone goes away from the spigot by more than the drawing allows, whichever side that
 * is turned to. A path's most-away only grows as it goes on, so no layout after it can mend that.
 */
export function forcedDoublingBack(ctx: ServiceCtx): ReadonlySet<string> {
  const lead = ctx.port?.lead?.path;
  const forced = new Set<string>();
  if (!lead) return forced;
  for (const terminal of ctx.terminals) {
    const spigots = terminal.variants?.length ? terminal.variants : [terminal];
    if (spigots.every((spigot) => awayAndBack(lead, spigot.port.lip).awayMm > DOUBLE_BACK_PATH_MM)) forced.add(terminal.element.id);
  }
  return forced;
}

/** The doublings back that are a layout's own: not a forced one, unless the layout doubles back from where it starts too. */
function layoutsDoublingBacks(ctx: ServiceCtx, option: Pick<ServiceOption, 'runs'>): DoublingBack[] {
  const found = doublingBacks(option.runs);
  if (!found.length) return found;
  const forced = forcedDoublingBack(ctx);
  if (!forced.size) return found;
  const paths = new Map(terminalPaths(option.runs).map((path) => [path.runId, path]));
  // (A run off the connection starts with its path: the layout's own starts at its last point.)
  const starts = ctx.port.lead!.path.length - 1;
  return found.filter((back) => {
    if (!forced.has(back.terminalId)) return true;
    const path = paths.get(back.runId)!;
    const spigot = path.points[path.points.length - 1]!;
    return awayAndBack(path.own, spigot).awayMm > DOUBLE_BACK_MM || awayAndBack(path.points.slice(starts), spigot).awayMm > DOUBLE_BACK_PATH_MM;
  });
}

/** A layout as built with the doubling back no layout avoids kept as a warning, saying so; any of its own stays an error. */
export function withForcedDoublingBack(ctx: ServiceCtx, option: ServiceOption): ServiceOption {
  if (!option.errors) return option;
  const forced = new Set(forcedDoublingBack(ctx));
  if (!forced.size) return option;
  for (const back of layoutsDoublingBacks(ctx, option)) forced.delete(back.terminalId);
  let kept = 0;
  const issues = option.issues.map((issue) => {
    if (issue.code !== 'DU_AUTO_DOUBLE_BACK' || issue.severity !== 'error' || !forced.has(DOUBLE_BACK_TERMINAL.get(issue) ?? '')) return issue;
    kept += 1;
    return { ...issue, severity: 'warning' as const, message: `${issue.message} The unit's connection goes away from it first: no layout reaches it straight.` };
  });
  return kept ? { ...option, issues, errors: option.errors - kept, warnings: option.warnings + kept } : option;
}

/**
 * Each all-flexible branch of `option` ending at its collar and damper again. The sizer keeps a branch's far end where
 * it was, so under a parent it narrows a stub grows a sliver of straight between damper and flexible: too short for a
 * hanger, no longer held by the parent's (ductSupports: a collar, a damper and flexible only), its runout bent tighter.
 */
export function withStubsAtCollars(ctx: ServiceCtx, option: ServiceOption): ServiceOption {
  if (!option.design || !option.runKeys) return option;
  const stubs = new Set(allRuns(option.design.root).flatMap((run) => (run.allFlex ? [run.key] : [])));
  const plans = new Map(option.plans.map((plan) => [plan.elementId, plan]));
  let moved = 0;
  const runs = option.runs.map((run) => {
    if (!stubs.has(option.runKeys!.get(run.id) ?? '')) return run;
    const straight = plans.get(run.id)?.pieces.find((piece) => piece.kind === 'straight');
    const spec = straight ? readDuctRunSpec(run) : null;
    if (!straight || !spec || spec.path.length !== 3) return run;
    const start = spec.path[0]!;
    const end = spec.path[1]!;
    const length = Math.hypot(end.x - start.x, end.y - start.y);
    if (straight.stationStartMm <= 0 || straight.stationStartMm >= length) return run;
    const share = straight.stationStartMm / length;
    moved += 1;
    const collarEnd = { x: start.x + (end.x - start.x) * share, y: start.y + (end.y - start.y) * share, z: end.z };
    return ductRunElementWithSpec(run, { ...spec, path: [start, collarEnd, spec.path[2]!] });
  });
  if (!moved) return option;
  // (The design's own notes and the sizing's stay; the planner's are found again.)
  const notes = option.issues.filter((issue) => !issue.runId || issue.code.startsWith('DU_SIZE_'));
  const verified = verifyRuns(ctx, runs, notes, option.terminalUpdates);
  if (verified.errors > option.errors) return option;
  const cost = priceDuctPlans(verified.plans, ctx.settings, verified.hangers, verified.straps, verified.filterPanels);
  cost.total += option.design.penalty;
  return {
    ...option, runs, plans: verified.plans, pressure: verified.pressure, espPa: verified.pressure.indexPa, cost,
    errors: verified.errors, warnings: verified.warnings, issues: verified.issues,
  };
}

export interface LayoutFaults {
  count: number;
  byCode: Record<string, number>;
}

/** A fault of a layout, and what it is at, where that is known. */
interface FoundFault {
  code: string;
  runId?: string;
  terminalId?: string;
  point?: Point2D;
}

/** The runs that leave the room (past a packaged unit's connection: that comes in from its unit). */
function runsOutside(ctx: ServiceCtx, option: ServiceOption): FoundFault[] {
  const ground = layoutGround(ctx);
  if (ground.kind !== 'room') return [];
  const found: FoundFault[] = [];
  for (const plan of option.plans) {
    const connection = plan.spec.leadLegs ?? 0;
    const legOf = new Map(plan.pieces.map((piece) => [piece.mark, piece.legIndex]));
    const out = ductBoxesOf(plan).find((body) => (legOf.get(body.mark) ?? connection) >= connection && !insideOutline(planCorners(body), ground.outline));
    if (out) found.push({ code: 'DU_AUTO_OUTSIDE', runId: plan.elementId, point: { x: out.centre.x, y: out.centre.y } });
  }
  return found;
}

function faultsFound(ctx: ServiceCtx, option: ServiceOption): FoundFault[] {
  const found: FoundFault[] = runsOutside(ctx, option);
  for (const issue of option.issues) {
    if (issue.severity === 'info' || COUNTED_APART.has(issue.code)) continue;
    if (issue.severity === 'warning' && NOT_THE_LAYOUTS.has(issue.code)) continue;
    found.push({ code: issue.code, runId: issue.runId, point: issue.point });
  }
  for (const back of layoutsDoublingBacks(ctx, option)) found.push({ code: 'DU_DOUBLE_BACK', terminalId: back.terminalId });
  for (let count = sectionsOffRule(option.sizingReport, option.runs).length; count > 0; count -= 1) found.push({ code: 'DU_SIZE_OFF_RULE' });
  const labels = new Map(ctx.terminals.map((terminal) => [terminal.element.id, terminal.element.label || 'A terminal']));
  for (const issue of windingIssues(option.runs, labels)) found.push({ code: 'DU_AUTO_WINDING', runId: issue.runId });
  const scene = [...withReplaced(ctx.baseScene, option.terminalUpdates), ...option.runs];
  for (const plan of option.plans) {
    const said = new Set<string>();
    for (const issue of getDuctSupportPlan(plan, scene, ctx.settings).issues) {
      const key = `${issue.code}|${issue.message}`;
      if (issue.severity === 'info' || said.has(key)) continue;
      said.add(key);
      found.push({ code: issue.code, runId: plan.elementId });
    }
  }
  return found;
}

export function layoutFaults(ctx: ServiceCtx, option: ServiceOption): LayoutFaults {
  const found = faultsFound(ctx, option);
  const byCode: Record<string, number> = {};
  for (const fault of found) byCode[fault.code] = (byCode[fault.code] ?? 0) + 1;
  return { count: found.length, byCode };
}

/**
 * The terminals whose place in a layout as built is at fault, for the search to hang them otherwise: the one a fault
 * names, else the one its run ends on, else the first one taken straight off that run (no seat for a hanger among its
 * take-offs), else the nearest one a runout from where it is could reach. A fault of none (a section off the rule, a
 * main's that only branches leave) names none.
 */
export function layoutCulprits(ctx: ServiceCtx, option: ServiceOption): string[] {
  const endsOn = new Map<string, string>();
  const specs = option.runs.map((run) => ({ id: run.id, spec: readDuctRunSpec(run) }));
  for (const { id, spec } of specs) {
    if (spec?.end.kind === 'terminal') endsOn.set(id, spec.end.terminalId);
  }
  const firstOff = new Map<string, { terminalId: string; at: number }>();
  for (const { spec } of specs) {
    if (spec?.start.kind !== 'tap' || spec.end.kind !== 'terminal') continue;
    const at = spec.start.legIndex * 1e7 + spec.start.stationMm;
    const first = firstOff.get(spec.start.parentRunId);
    if (!first || at < first.at) firstOff.set(spec.start.parentRunId, { terminalId: spec.end.terminalId, at });
  }
  const culprits = new Set<string>();
  for (const { runId, terminalId, point } of faultsFound(ctx, option)) {
    let culprit = terminalId ?? (runId ? endsOn.get(runId) ?? firstOff.get(runId)?.terminalId : undefined);
    if (!culprit && point) {
      let within = ctx.settings.flexMaxLengthMm;
      for (const terminal of ctx.terminals) {
        const away = Math.hypot(terminal.port.lip.x - point.x, terminal.port.lip.y - point.y);
        if (away >= within) continue;
        within = away;
        culprit = terminal.element.id;
      }
    }
    if (culprit) culprits.add(culprit);
  }
  return [...culprits];
}

/** The terminals whose place kept a design from being built at all, by what the optimiser reports of each failure. */
export function buildCulprits(design: ServiceDesign, failures: readonly TreeFailure[]): string[] {
  const runs = new Map(allRuns(design.root).map((run) => [run.key, run]));
  const culprits = new Set<string>();
  for (const { failure } of failures) {
    const run = runs.get(failure.runKey);
    const taken = failure.tap !== undefined ? run?.taps[failure.tap]?.child : undefined;
    for (const at of [taken, run]) {
      if (at?.end.kind !== 'terminal') continue;
      culprits.add(at.end.terminal.element.id);
      break;
    }
  }
  return [...culprits];
}

/** The rule a searched layout must pass: its faults where it may stand in (0: none), null where it may not. */
export interface StandIn {
  (option: ServiceOption): number | null;
  /** Today's answer is offered and has faults: one with fewer may stand in for it. */
  readonly fewerMayDo: boolean;
  /** Today's faults (0: none, or nothing offered). */
  readonly todayFaults: number;
  /**
   * The same judgement but for the fan, where the fan alone may refuse: another service is still to be laid on it and
   * today's is offered, so the layout may draw no more than today's. Null otherwise. The whole design (both services
   * against the unit's fan) weighs such a layout.
   */
  readonly withoutFan: (option: ServiceOption) => number | null;
}

/**
 * The rule a searched layout, built, sized and verified as today's were, must pass to stand in for `today`: the option
 * that would be offered without the search (null: none is clean, so the service has no layout).
 * `fanLeftPa`: what the fan has left for this service; null where another service is still to be laid on it, and then
 * the layout may draw no more than today's.
 * `cheaperOnly`: one without faults stands in for an offered one only where it costs less over its life, whatever
 * today's faults: for a service of up to the grouped router's terminals, whose route today's search makes well (the
 * user's two-unit office, insulated: a split trunk with one runout 10 mm over the flex limit was replaced at a quarter
 * more). A large service's faulty route may be replaced dearer (the user's halls: dozens of faults).
 */
export function standInRule(
  ctx: ServiceCtx, today: ServiceOption | null, pricePerPa: number, fanLeftPa: number | null, cheaperOnly = false,
): StandIn {
  const offered = today && today.errors === 0 ? today : null;
  const was = offered ? layoutFaults(ctx, offered) : null;
  const lifeCycle = (option: ServiceOption) => option.cost.total + pricePerPa * option.espPa;
  const cheaper = (option: ServiceOption) => offered !== null && lifeCycle(option) < lifeCycle(offered) - 0.5;
  const withinFan = (option: ServiceOption) => (offered !== null && option.espPa <= offered.espPa + 0.5)
    || (fanLeftPa === null ? offered === null : option.espPa <= fanLeftPa + 1e-6);
  const judge = (option: ServiceOption, fan = true): number | null => {
    if (option.errors !== 0 || (fan && !withinFan(option))) return null;
    const faults = layoutFaults(ctx, option);
    if (!faults.count) return !offered || (!cheaperOnly && was!.count > 0) || cheaper(option) ? 0 : null;
    if (!was || faults.count >= was.count || !cheaper(option)) return null;
    return Object.entries(faults.byCode).every(([code, count]) => count <= (was.byCode[code] ?? 0)) ? faults.count : null;
  };
  const fanPending = fanLeftPa === null && offered !== null;
  return Object.assign((option: ServiceOption) => judge(option), {
    fewerMayDo: Boolean(was && was.count > 0), todayFaults: was?.count ?? 0,
    withoutFan: (option: ServiceOption) => (fanPending ? judge(option, false) : null),
  });
}

/**
 * A searched layout whose only errors are diffusers reached by doubling back or fed from behind: those kept as
 * warnings, as today's large services keep theirs (withZonedTolerances), so the rule weighs it by its faults.
 */
export function withToleratedDoublingBack(option: ServiceOption): ServiceOption {
  const tolerated = (issue: ServiceOption['issues'][number]) => issue.severity === 'error' && (issue.code === 'DU_AUTO_DOUBLE_BACK' || issue.code === 'DU_TERMINAL_APPROACH');
  const count = option.issues.filter(tolerated).length;
  if (!count || count < option.errors) return option;
  return {
    ...option, errors: option.errors - count, warnings: option.warnings + count,
    issues: option.issues.map((issue) => (tolerated(issue)
      ? { ...issue, severity: 'warning' as const, message: `${issue.message} (Kept: the whole layout searched has fewer faults than the route it replaces.)` } : issue)),
  };
}

/**
 * A finished design tidied (docs/hvac-duct-shape.md, part 3; the user's hall of 27 November). With every duct of the
 * service laid, a terminal reached badly (its duct doubling back to it, coming at its inlet from behind, winding round
 * to it, or making a U-turn on the way: going past it and coming back) is fed again from the nearest duct of the system
 * that reaches it cleanly: a take-off on that duct's side facing it, the branch built as every layout builds its
 * branches, its inlet turned to face it where the face is symmetric. Worst first, one at a time, each new branch in the
 * way of the next. The design is then sized again and verified as a whole, and kept only where it is no worse: no
 * error more, and fewer faults at no more cost over its life, or as few for less.
 *
 * A terminal at the end of a take-off's branch is fed again: a branch of its own goes; one that serves others on the
 * way is cut back past its last take-off. One a split or a plenum feeds stays.
 */
import type { HvacElement, Point2D } from '../../../../../types';
import { listNetworkPipeLanes } from '../../networkPipeClearance';
import { addRunObstacles, newBuild, type AutoDuctIssue, type Build, type ServiceCtx, type TerminalCtx } from '../ductAutoContext';
import { windingIssues } from '../ductAutoWinding';
import { legNormal, tapAttachment } from '../ductBranches';
import { planDuctRunSpec, type DuctFabricationPlan } from '../ductFabricationPlanner';
import { ductRunElementWithSpec } from '../ductFollow';
import { ductLegs } from '../ductGeometry';
import { doublingBacks } from '../ductRouteShape';
import { sectionsOffRule } from '../ductRuleBreaks';
import type { DuctDesignSettings } from '../ductSettings';
import { getDuctSupportPlan, takeOffHangerClearanceMm } from '../ductSupports';
import { readDuctRunSpec, type DuctRunSpec, type DuctSide, type DuctTapStart } from '../ductTypes';
import { findDuctClashes } from '../ductVolumes';

import { withReplaced } from './designTree';
import type { ServiceOption } from './ductOptimizer';

/** How far from a duct's centreline a terminal may be fed again from it (mm, in plan). */
export const TIDY_REACH_MM = 5000;
/** Take-off places tried along a leg, either side of the terminal's foot on it (mm). */
const STATION_STEPS_MM: readonly number[] = [0, -300, 300, -600, 600, -900, 900, -1200, 1200, -1500, 1500];
/** Places tried for a terminal, the nearest first. */
const PLACES_TRIED = 16;
/** A new take-off keeps this clear of one already on the leg, past that one's half width (mm): its own and their windows. */
const TAKE_OFF_APART_MM = 500;
/** Of a branch cut back, the straight between its last take-off's hanger clearance and its cap's: a hanger's seat (mm). */
const HANGER_SEAT_MM = 50;
/** A take-off keeps this clear of its leg's ends, where its fittings are (mm). */
const LEG_END_CLEAR_MM = 400;
/** The faults the pass mends, and how bad each counts where no length says it (mm). */
export const TIDIED_CODES: ReadonlySet<string> = new Set(['DU_AUTO_DOUBLE_BACK', 'DU_TERMINAL_APPROACH', 'DU_AUTO_WINDING']);
const FROM_BEHIND_WEIGHT_MM = 1500;
const WINDING_WEIGHT_MM = 3000;
/** How far past its footprint's corner a terminal's spigot may reach out to its duct (mm): slack, a lower bound's. */
const SPIGOT_REACH_MM = 300;
/** Two turns make a U-turn this close to 180°. */
const U_TURN_TOLERANCE_RAD = (2 * Math.PI) / 180;
/** A tidied design no faultier is kept where it is cheaper over its life by more than this (its currency). */
const CHEAPER_BY = 1;

export interface TidyTap {
  legIndex: number;
  stationMm: number;
  side: DuctSide;
}

export interface TidyTools {
  /**
   * A branch from a take-off on `parent` to `terminal` (the take-off's fitting as the branch's first section and the
   * parent's take it), its inlet side chosen (recorded in `build.terminals`); null: none.
   */
  branch(parent: HvacElement, tap: TidyTap, terminal: TerminalCtx, scene: HvacElement[], build: Build): HvacElement | null;
  /** The option with these runs and turned terminals, sized again and verified as its pipeline does. */
  remake(option: ServiceOption, runs: HvacElement[], terminalUpdates: HvacElement[]): ServiceOption;
  /** The price of a pascal of fan pressure over the unit's life (life-cycle cost = first cost + this × pressure). */
  pricePerPa: number;
  /** When to stop looking (ms since the epoch). */
  deadline: number;
}

export interface TidyResult {
  option: ServiceOption;
  /** The terminals fed again (empty: the option as it was). */
  refed: string[];
  /** Take-off places tried. */
  tried: number;
}

/** The terminals the option reaches badly, worst first, and how badly (mm). */
export function badlyReached(ctx: ServiceCtx, option: Pick<ServiceOption, 'runs' | 'plans'>): Array<[string, number]> {
  const labels = new Map(ctx.terminals.map((terminal) => [terminal.element.id, terminal.element.label || terminal.element.id]));
  const specs = new Map(option.runs.flatMap((run) => {
    const spec = readDuctRunSpec(run);
    return spec ? [[run.id, spec] as const] : [];
  }));
  const badness = new Map<string, number>();
  const mark = (terminalId: string, mm: number) => badness.set(terminalId, Math.max(badness.get(terminalId) ?? 0, mm));
  for (const found of doublingBacks(option.runs)) mark(found.terminalId, found.awayMm);
  for (const plan of option.plans) {
    if (plan.spec.end.kind === 'terminal' && plan.issues.some((issue) => issue.code === 'DU_TERMINAL_APPROACH')) mark(plan.spec.end.terminalId, FROM_BEHIND_WEIGHT_MM);
  }
  for (const issue of windingIssues(option.runs, labels)) {
    const spec = issue.runId ? specs.get(issue.runId) : undefined;
    if (spec?.end.kind === 'terminal') mark(spec.end.terminalId, WINDING_WEIGHT_MM);
  }
  for (const spec of specs.values()) {
    const mm = spec.end.kind === 'terminal' ? uTurnMm(spec.path) : 0;
    if (mm > 0 && spec.end.kind === 'terminal') mark(spec.end.terminalId, mm);
  }
  return [...badness].sort((a, b) => b[1] - a[1]);
}

/**
 * The worst U-turn on a run's way, seen from above: two turns the same way that make 180°, the duct going past and
 * coming back; how far, the shorter of its two sides (mm; 0: none). (Not checked as a fault: a duct round something in
 * its way may have to. Fed again from a duct close by only where that is shorter.)
 */
export function uTurnMm(path: ReadonlyArray<{ x: number; y: number }>): number {
  const points: Point2D[] = [];
  for (const point of path) {
    const last = points.at(-1);
    if (last && Math.hypot(point.x - last.x, point.y - last.y) < 1) continue;
    const before = points.at(-2);
    // (A point on the line through the two before it is no turn.)
    if (before && last && Math.abs((last.x - before.x) * (point.y - last.y) - (last.y - before.y) * (point.x - last.x))
      < 1e-6 * Math.hypot(last.x - before.x, last.y - before.y) * Math.hypot(point.x - last.x, point.y - last.y)) {
      points[points.length - 1] = { x: point.x, y: point.y };
      continue;
    }
    points.push({ x: point.x, y: point.y });
  }
  const heading = (k: number) => Math.atan2(points[k + 1]!.y - points[k]!.y, points[k + 1]!.x - points[k]!.x);
  const turn = (k: number) => {
    const raw = heading(k) - heading(k - 1);
    return Math.atan2(Math.sin(raw), Math.cos(raw));
  };
  const side = (k: number) => Math.hypot(points[k + 1]!.x - points[k]!.x, points[k + 1]!.y - points[k]!.y);
  let worst = 0;
  for (let k = 1; k + 2 < points.length; k += 1) {
    if (Math.abs(Math.abs(turn(k) + turn(k + 1)) - Math.PI) < U_TURN_TOLERANCE_RAD) worst = Math.max(worst, Math.min(side(k - 1), side(k + 1)));
  }
  return worst;
}

/**
 * Where a terminal could be taken off another duct: each level rigid leg within reach, along it either side of the
 * terminal's foot, clear of the take-offs already on the leg (a take-off's width and its windows apart), the nearest
 * first.
 */
export function placesNear(runs: readonly HvacElement[], centre: Point2D): Array<{ parent: HvacElement; tap: TidyTap; distance: number }> {
  const places: Array<{ parent: HvacElement; tap: TidyTap; distance: number }> = [];
  // The take-offs on each leg of each run: their stations and half widths.
  const taken = new Map<string, Array<{ station: number; half: number }>>();
  for (const run of runs) {
    const spec = readDuctRunSpec(run);
    if (spec?.start.kind !== 'tap') continue;
    const first = spec.legs[0]!;
    const key = `${spec.start.parentRunId}|${spec.start.legIndex}`;
    taken.set(key, [...(taken.get(key) ?? []), { station: spec.start.stationMm, half: (first.diameterMm ?? first.widthMm) / 2 }]);
  }
  for (const parent of runs) {
    const spec = readDuctRunSpec(parent);
    if (!spec) continue;
    const legs = ductLegs(spec);
    // (A run ending on a terminal's flexible runout has it as its last leg.)
    const lastRigid = spec.end.kind === 'terminal' && spec.end.flex ? legs.length - 2 : legs.length - 1;
    for (const leg of legs) {
      if (leg.index > lastRigid || leg.vertical || leg.sloped || leg.lengthMm < 2 * LEG_END_CLEAR_MM) continue;
      const along = (centre.x - leg.start.x) * leg.direction.x + (centre.y - leg.start.y) * leg.direction.y;
      const normal = legNormal(leg.direction);
      const across = (centre.x - leg.start.x) * normal.x + (centre.y - leg.start.y) * normal.y;
      if (Math.abs(across) > TIDY_REACH_MM) continue;
      const others = taken.get(`${parent.id}|${leg.index}`) ?? [];
      const seen = new Set<number>();
      for (const step of STATION_STEPS_MM) {
        const station = Math.round(Math.max(LEG_END_CLEAR_MM, Math.min(leg.lengthMm - LEG_END_CLEAR_MM, along + step)));
        if (seen.has(station) || others.some((other) => Math.abs(other.station - station) < other.half + TAKE_OFF_APART_MM)) continue;
        seen.add(station);
        places.push({ parent, tap: { legIndex: leg.index, stationMm: station, side: across >= 0 ? 1 : -1 }, distance: Math.abs(across) + Math.abs(station - along) });
      }
    }
  }
  return places.sort((a, b) => a.distance - b.distance);
}

/** From a take-off's place on its parent's wall to a point, in a straight line seen from above (mm). */
export function fromWallMm(parent: HvacElement, tap: TidyTap, to: Point2D): number {
  const spec = readDuctRunSpec(parent)!;
  const leg = ductLegs(spec)[tap.legIndex]!;
  const section = spec.legs[tap.legIndex]!;
  const half = (section.diameterMm ?? section.widthMm) / 2;
  const normal = legNormal(leg.direction);
  const x = leg.start.x + leg.direction.x * tap.stationMm + normal.x * tap.side * half;
  const y = leg.start.y + leg.direction.y * tap.stationMm + normal.y * tap.side * half;
  return Math.hypot(to.x - x, to.y - y);
}

/**
 * A run cut back to just past its last take-off, ending in a cap there: what is left of a branch whose end terminal is
 * fed from elsewhere (null: something other than take-offs leaves it, or its last take-off is on a riser). It ends far
 * enough past the take-offs' openings to be hung there (ductSupports.ts): a hanger's clearance from the opening, its
 * seat, and the clearance it keeps from the cap's joint.
 */
export function trimmedRun(run: HvacElement, children: readonly HvacElement[], settings: DuctDesignSettings): HvacElement | null {
  const spec = readDuctRunSpec(run);
  if (!spec || !children.length) return null;
  const taps = children.map((child) => ({ child, start: readDuctRunSpec(child)?.start }));
  if (taps.some((entry) => entry.start?.kind !== 'tap')) return null;
  const last = taps.reduce((a, b) => {
    const [sa, sb] = [a.start as DuctTapStart, b.start as DuctTapStart];
    return sb.legIndex > sa.legIndex || (sb.legIndex === sa.legIndex && sb.stationMm > sa.stationMm) ? b : a;
  });
  const start = last.start as DuctTapStart;
  const leg = ductLegs(spec)[start.legIndex];
  if (!leg || leg.vertical) return null;
  // (The furthest opening on that leg: a wide take-off just before the last may reach further along.)
  const openingTo = Math.max(...taps.filter((entry) => (entry.start as DuctTapStart).legIndex === start.legIndex).map((entry) => {
    const tap = entry.start as DuctTapStart;
    const first = readDuctRunSpec(entry.child)!.legs[0]!;
    return tapAttachment(spec, tap, first, 1, settings)?.openingToMm ?? tap.stationMm + (first.diameterMm ?? first.widthMm) / 2;
  }));
  const past = takeOffHangerClearanceMm(settings, spec.insulationThicknessMm ?? 0) + HANGER_SEAT_MM + settings.hangerJointClearanceMm;
  const cut = Math.min(leg.lengthMm, openingTo + past);
  const a = spec.path[start.legIndex]!;
  const path = [...spec.path.slice(0, start.legIndex + 1), { ...a, x: a.x + leg.direction.x * cut, y: a.y + leg.direction.y * cut }];
  const nodeOverrides = Object.fromEntries(Object.entries(spec.nodeOverrides ?? {}).filter(([node]) => Number(node) <= start.legIndex));
  const inline = (spec.inline ?? []).filter((entry) => entry.legIndex < start.legIndex || (entry.legIndex === start.legIndex && entry.stationMm < cut - 100));
  return ductRunElementWithSpec(run, {
    ...spec, path, legs: spec.legs.slice(0, start.legIndex + 1), end: { kind: 'end-cap' }, nodeOverrides,
    ...(spec.inline ? { inline } : {}),
  });
}

const errorsOf = (issues: readonly { severity: string }[]) => issues.filter((issue) => issue.severity === 'error').length;

/** A run's hangers the review counts as faults: where none can go that its rules want (ductSupports.ts). */
const hangerFaults = (plan: DuctFabricationPlan, scene: readonly HvacElement[], settings: DuctDesignSettings) => getDuctSupportPlan(plan, scene, settings).issues
  .filter((issue) => issue.severity === 'error' || issue.severity === 'warning').length;

/**
 * An option's faults (errors and warnings, its hangers' too: what the review counts) and the hard ones among them
 * (errors the pass does not mend).
 */
export function faultCount(ctx: ServiceCtx, option: Pick<ServiceOption, 'issues' | 'plans' | 'runs' | 'terminalUpdates' | 'sizingReport'>): { faults: number; hard: number } {
  const faults = option.issues.filter((issue) => issue.severity === 'error' || issue.severity === 'warning');
  const scene = [...withReplaced(ctx.baseScene, option.terminalUpdates), ...option.runs];
  const hangers = option.plans.reduce((sum, plan) => sum + hangerFaults(plan, scene, ctx.settings), 0);
  // (And its sections held narrower than the sizing rule: the review counts each.)
  const offRule = sectionsOffRule(option.sizingReport, option.runs).length;
  return { faults: faults.length + hangers + offRule, hard: faults.filter((issue) => issue.severity === 'error' && !TIDIED_CODES.has(issue.code)).length };
}

const lifeCycle = (option: Pick<ServiceOption, 'cost' | 'espPa'>, pricePerPa: number) => option.cost.total + pricePerPa * option.espPa;

/** A design as the tidy pass judges it: its faults (as the review counts them), the hard ones, its errors, its cost over its life. */
export interface TidyScore {
  faults: number;
  hard: number;
  errors: number;
  life: number;
}

/**
 * A tidied design kept over the original: no hard fault or error more, and fewer faults at no more cost over its life,
 * or as few for less (a U-turn gone is no fault less, only duct).
 */
export function keptAsBetter(before: TidyScore, after: TidyScore): boolean {
  return after.hard <= before.hard && after.errors <= before.errors
    && ((after.faults < before.faults && after.life <= before.life + 0.5) || (after.faults <= before.faults && after.life < before.life - CHEAPER_BY));
}

/**
 * The remade option where the original kept the faults the pass mends as warnings (a large zoned system's
 * tolerances): those it still has, kept so too.
 */
export function asTolerated(remade: ServiceOption, original: ServiceOption): ServiceOption {
  const tolerant = original.issues.some((issue) => TIDIED_CODES.has(issue.code) && issue.severity === 'warning');
  if (!tolerant) return remade;
  const issues: AutoDuctIssue[] = remade.issues.map((issue) => (issue.severity === 'error' && TIDIED_CODES.has(issue.code)
    ? { ...issue, severity: 'warning' as const, message: `${issue.message} (Kept: no zone of this large system reaches it otherwise.)` } : issue));
  return { ...remade, issues, errors: errorsOf(issues), warnings: issues.filter((issue) => issue.severity === 'warning').length };
}

/** The design with its badly reached terminals fed again where that leaves it no worse (see above). */
export function tidiedOption(ctx: ServiceCtx, option: ServiceOption, tools: TidyTools): TidyResult {
  const bad = badlyReached(ctx, option);
  if (!bad.length) return { option, refed: [], tried: 0 };
  const terminals = new Map(ctx.terminals.map((terminal) => [terminal.element.id, terminal]));
  const specOf = (run: HvacElement) => readDuctRunSpec(run) as DuctRunSpec;
  const changes: Change[] = [];
  let tried = 0;
  const lengthOf = (run: HvacElement, scene: HvacElement[]) => planDuctRunSpec(run.id, specOf(run), { settings: ctx.settings, scene })
    .pieces.reduce((sum, piece) => sum + piece.lengthMm, 0);
  for (const [terminalId] of bad) {
    if (Date.now() > tools.deadline) break;
    const { runs, turned } = applied(option, changes);
    const terminal = terminals.get(terminalId);
    const feed = runs.find((run) => {
      const end = readDuctRunSpec(run)?.end;
      return end?.kind === 'terminal' && end.terminalId === terminalId;
    });
    if (!terminal || !feed) continue;
    const feedSpec = specOf(feed);
    const children = runs.filter((run) => {
      const start = readDuctRunSpec(run)?.start;
      return start !== undefined && 'parentRunId' in start && start.parentRunId === feed.id;
    });
    // A branch of its own goes; one that feeds others on the way is cut back past its last take-off.
    const trimmed = children.length ? trimmedRun(feed, children, ctx.settings) : null;
    if (children.length ? !trimmed : feedSpec.start.kind !== 'tap') continue;
    const others = runs.filter((run) => run.id !== feed.id).concat(trimmed ? [trimmed] : []);
    const fullScene = [...withReplaced(ctx.baseScene, [...turned.values()]), ...runs];
    const scene = [...withReplaced(ctx.baseScene, [...turned.values()]), ...others];
    // What feeding it again takes away: the whole branch, or its part past the last take-off; the new one is shorter.
    const removed = lengthOf(feed, fullScene) - (trimmed ? lengthOf(trimmed, scene) : 0);
    // The hangers it may not have that go with it (the review counts each): the new branch may have no more.
    const feedPlan = planDuctRunSpec(feed.id, feedSpec, { settings: ctx.settings, scene: fullScene });
    let unhungFreed = hangerFaults(feedPlan, fullScene, ctx.settings);
    if (trimmed) {
      const cutPlan = planDuctRunSpec(trimmed.id, specOf(trimmed), { settings: ctx.settings, scene });
      unhungFreed -= hangerFaults(cutPlan, scene, ctx.settings);
      if (errorsOf(cutPlan.issues) > errorsOf(feedPlan.issues) || unhungFreed < 0 || clashesNear(ctx, scene, [trimmed])) continue;
    }
    const centre = { x: terminal.element.position.x + terminal.element.width / 2, y: terminal.element.position.y + terminal.element.depth / 2 };
    const build = newBuild();
    for (const run of others) addRunObstacles(ctx, build, run);
    let best: { branch: HvacElement; side: TerminalCtx; length: number } | null = null;
    // (Each parent's errors as it is, worked out once for this terminal's places.)
    const parentErrors = new Map<string, number>();
    const reach = Math.hypot(terminal.element.width, terminal.element.depth) / 2 + SPIGOT_REACH_MM;
    for (const place of placesNear(others, centre).slice(0, PLACES_TRIED)) {
      if (Date.now() > tools.deadline) break;
      // (No branch is shorter than the straight line from its parent's wall to the terminal's spigot: one that could
      // not be shorter than what it replaces, or than the best found, is not built.)
      const least = fromWallMm(place.parent, place.tap, centre) - reach;
      if (least >= removed || (best && least >= best.length)) continue;
      tried += 1;
      const trial: Build = { extra: build.extra, notes: [] };
      const branch = tools.branch(place.parent, place.tap, terminal, scene, trial);
      if (!branch) continue;
      const side = trial.terminals?.get(terminalId) ?? terminal;
      const sided = [...withReplaced(scene, [side.element]), branch];
      const plan = planDuctRunSpec(branch.id, specOf(branch), { settings: ctx.settings, scene: sided });
      // (A branch too big for its parent's section as it is: the design is sized again, and judged then.)
      const blocking = plan.issues.filter((issue) => (issue.severity === 'error' && issue.code !== 'DU_TAP_TOO_BIG') || TIDIED_CODES.has(issue.code));
      if (blocking.length) continue;
      const length = plan.pieces.reduce((sum, piece) => sum + piece.lengthMm, 0);
      if (length >= removed || (best && length >= best.length)) continue;
      if (hangerFaults(plan, sided, ctx.settings) > unhungFreed) continue;
      // Its parent keeps every rule with the take-off on it.
      const parentSpec = specOf(place.parent);
      if (!parentErrors.has(place.parent.id)) parentErrors.set(place.parent.id, errorsOf(planDuctRunSpec(place.parent.id, parentSpec, { settings: ctx.settings, scene }).issues));
      if (errorsOf(planDuctRunSpec(place.parent.id, parentSpec, { settings: ctx.settings, scene: sided }).issues) > parentErrors.get(place.parent.id)!) continue;
      if (doublingBacks([...others, branch]).some((found) => found.terminalId === terminalId)) continue;
      // Nothing it passes through: another duct, a terminal, equipment, a pipe.
      if (clashesNear(ctx, sided, [branch])) continue;
      best = { branch, side, length };
    }
    if (!best) continue;
    changes.push({ terminalId, feedId: feed.id, trimmed, branch: best.branch, side: best.side });
  }
  if (!changes.length) return { option, refed: [], tried };
  const was: TidyScore = { ...faultCount(ctx, option), errors: option.errors, life: lifeCycle(option, tools.pricePerPa) };
  const judge = (kept: readonly Change[]) => {
    const { runs, turned } = applied(option, kept);
    const remade = asTolerated(tools.remake(option, runs, [...turned.values()]), option);
    const after: TidyScore = { ...faultCount(ctx, remade), errors: remade.errors, life: lifeCycle(remade, tools.pricePerPa) };
    return { remade, ok: keptAsBetter(was, after), faults: after.faults };
  };
  // The changes but those on these runs, and those taken off them.
  const without = (list: readonly Change[], runIds: ReadonlySet<string>) => {
    const dropped = new Set<string>();
    return list.filter((change) => {
      const parentId = (readDuctRunSpec(change.branch)!.start as DuctTapStart).parentRunId;
      const out = runIds.has(change.branch.id) || (change.trimmed !== null && runIds.has(change.trimmed.id)) || dropped.has(parentId);
      if (out) dropped.add(change.branch.id);
      return !out;
    });
  };
  let kept: readonly Change[] = changes;
  let verdict = judge(kept);
  // An error the whole finds that each change on its own did not (sizes changed, two new branches meeting): the changes
  // whose runs it is on are left out, and those taken off them, and the rest judged once more.
  if (!verdict.ok) {
    const blamed = new Set(verdict.remade.issues.filter((issue) => issue.severity === 'error' && !TIDIED_CODES.has(issue.code)).flatMap((issue) => (issue.runId ? [issue.runId] : [])));
    const next = without(kept, blamed);
    if (!next.length) return { option, refed: [], tried };
    if (next.length < kept.length) {
      kept = next;
      verdict = judge(kept);
    }
  }
  // A new branch the sizing left with nowhere to hang it (its parent resized, its hangers moved off the take-off), or
  // a cut run with fewer hangers than it had whole: left out too, where the rest is then kept, or better still. (The
  // user's hall in the app: 11 changes, a fault more for 1,700 less over its life; without the 5 unhung, 4 faults fewer.)
  const unhung = unhungRuns(ctx, option, verdict.remade, kept);
  if (unhung.size) {
    const next = without(kept, unhung);
    const second = next.length ? judge(next) : null;
    if (second?.ok && (!verdict.ok || second.faults < verdict.faults)) {
      kept = next;
      verdict = second;
    }
  }
  if (!verdict.ok) return { option, refed: [], tried };
  return { option: noted(ctx, { ...verdict.remade, key: `${option.key}|tidy` }, kept), refed: kept.map((change) => change.terminalId), tried };
}

/** A design's ducts as laid: its runs, their plans, the terminals it turned. */
type Laid = Pick<ServiceOption, 'runs' | 'plans' | 'terminalUpdates'>;

/**
 * Of these changes, the new branches whose runs the remade design hangs less well than the original hung the duct
 * they replace: the new branch's and the cut run's unhung hangers more than the whole run's were.
 */
export function unhungRuns(ctx: Pick<ServiceCtx, 'baseScene' | 'settings'>, original: Laid, remade: Laid, changes: readonly Pick<Change, 'feedId' | 'trimmed' | 'branch'>[]): Set<string> {
  const hangersOf = (option: Laid) => {
    const scene = [...withReplaced(ctx.baseScene, option.terminalUpdates), ...option.runs];
    return new Map(option.plans.map((plan) => [plan.elementId, hangerFaults(plan, scene, ctx.settings)]));
  };
  const [was, now] = [hangersOf(original), hangersOf(remade)];
  return new Set(changes.flatMap((change) => {
    const after = (now.get(change.branch.id) ?? 0) + (change.trimmed ? now.get(change.trimmed.id) ?? 0 : 0);
    return after > (was.get(change.feedId) ?? 0) ? [change.branch.id] : [];
  }));
}

/** The tidied option, saying what was tidied (a note the review keeps with the unit). */
function noted(ctx: ServiceCtx, option: ServiceOption, changes: readonly Change[]): ServiceOption {
  const labels = new Map(ctx.terminals.map((terminal) => [terminal.element.id, terminal.element.label || 'a terminal']));
  const named = changes.map((change) => labels.get(change.terminalId) ?? 'a terminal');
  const list = named.length > 4 ? `${named.slice(0, 4).join(', ')} and ${named.length - 4} more` : named.join(', ');
  return {
    ...option,
    issues: [...option.issues, {
      code: 'DU_AUTO_TIDY', severity: 'info', service: ctx.service,
      message: `${changes.length === 1 ? 'One diffuser' : `${changes.length} diffusers`} fed again from the duct beside ${changes.length === 1 ? 'it' : 'them'}, not by a duct going past and back or round to the far side (${list}).`,
    }],
  };
}

/** A terminal fed again: the run that fed it (gone, or cut back), and the branch that now does. */
export interface Change {
  terminalId: string;
  feedId: string;
  trimmed: HvacElement | null;
  branch: HvacElement;
  side: TerminalCtx;
}

/** The option's runs and turned terminals with these changes made, in order. */
function applied(option: ServiceOption, changes: readonly Change[]): { runs: HvacElement[]; turned: Map<string, HvacElement> } {
  let runs = [...option.runs];
  const turned = new Map(option.terminalUpdates.map((element) => [element.id, element]));
  for (const change of changes) {
    runs = runs.filter((run) => run.id !== change.feedId).concat(change.trimmed ? [change.trimmed] : [], [change.branch]);
    if (change.side.turnedTo !== undefined) turned.set(change.terminalId, change.side.element);
    else turned.delete(change.terminalId);
  }
  return { runs, turned };
}

/** How far round new runs the clash check looks for what they might pass through (mm). */
const CLASH_LOOK_MM = 1500;

/** Whether new runs pass through another duct, a terminal, equipment or a pipe: the clash check, on what is near them. */
function clashesNear(ctx: ServiceCtx, scene: readonly HvacElement[], fresh: readonly HvacElement[]): boolean {
  const ids = new Set(fresh.map((run) => run.id));
  const points = fresh.flatMap((run) => readDuctRunSpec(run)?.path ?? []);
  if (!points.length) return false;
  const box = {
    minX: Math.min(...points.map((point) => point.x)) - CLASH_LOOK_MM, maxX: Math.max(...points.map((point) => point.x)) + CLASH_LOOK_MM,
    minY: Math.min(...points.map((point) => point.y)) - CLASH_LOOK_MM, maxY: Math.max(...points.map((point) => point.y)) + CLASH_LOOK_MM,
  };
  const near = (element: HvacElement) => {
    const path = readDuctRunSpec(element)?.path;
    const xs = path ? path.map((point) => point.x) : [element.position.x, element.position.x + element.width];
    const ys = path ? path.map((point) => point.y) : [element.position.y, element.position.y + element.depth];
    return Math.max(...xs) >= box.minX && Math.min(...xs) <= box.maxX && Math.max(...ys) >= box.minY && Math.min(...ys) <= box.maxY;
  };
  const subset = scene.filter((element) => ids.has(element.id) || near(element));
  return findDuctClashes(subset, ctx.settings, listNetworkPipeLanes(subset)).some((clash) => ids.has(clash.ductId) || ids.has(clash.otherId));
}

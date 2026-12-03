/**
 * A large service's whole layout searched at once (docs/hvac-route-quality.md, step 2): a main with straight branches
 * square to it, every diffuser hung on one of them by a stub (flexible all the way), a short rigid branch, or at the
 * branch's end. The main runs on the collar's axis or stepped to a parallel line, or across the collar off a split.
 *
 * Within that family it is dynamic programming, not rules of thumb, at two levels:
 *  - a branch (`bestBranch`): its diffusers in their order out from the main, each on one of the ways it may hang, the
 *    stretches between priced at what they still carry;
 *  - the main (`bestMains`): a state is how many diffusers each side has hung and where the last take-off stands. The
 *    main's cost to the next is linear in the distance, so one sweep with a running minimum finds it.
 * So the number of branches, where each stands and who hangs on which are chosen together (both programmes are
 * layoutProgramme.ts's, proven against every possibility counted out): the best on the model for that main and height,
 * of the few ways kept for each diffuser on a lattice, with branches taking diffusers next to each other along the
 * main (they never cross). Not the best of every tree.
 *
 * The prices are the sizing model's and each section the constant-friction one. A runout counts only where the planner's
 * own rules pass it, a path only where it doesn't double back (but for what a packaged unit's connection forces:
 * layoutChoice.ts). What comes out only ranks: each design is sized, built, checked and priced like any other, and
 * where that finds a fault the main is solved again without that place (SearchedLayout.again). Every duct and runout
 * stays inside the room the service is in, whatever its walls' height (layoutBounds.ts). PURE.
 */
import type { Point2D } from '../../../../../types';
import { portEntryDirection } from '../ductAirPorts';
import {
  branchStubMm,
  flexFit,
  flexOk,
  runoutClear,
  runoutPath,
  segmentBlocked,
  toLocal,
  toWorld,
  type ServiceCtx,
  type TerminalCtx,
} from '../ductAutoContext';
import { legNormal } from '../ductBranches';
import { buildDuctRunDraftElement } from '../ductDraft';
import { planDuctRunSpec } from '../ductFabricationPlanner';
import { sizeRectangular, sizeRound } from '../ductSizing';
import { basisLimits, type DuctSizingPart } from '../ductSystemSizing';
import { approachBehindLimitMm, approachPassLimitMm, terminalApproach } from '../ductTerminalApproach';
import { isRoundLeg, readDuctRunSpec, type DuctLeg, type DuctSystemSizing, type DuctTapStyle } from '../ductTypes';

import { allRuns, computeFlows, type DesignTap, type RunDesign, type ServiceDesign } from './designTree';
import { insideOutline, layoutGround, runoutInside } from './layoutBounds';
import { forcedDoublingBack } from './layoutChoice';
import { bestAlongMain, bestBranchWays, type BranchWay, type MainEnding } from './layoutProgramme';
import { ROUTE_CLEARANCE_MM } from './routingGraph';
import { SizingModel } from './sizingModel';

/** Where take-offs may stand along a main (mm). */
const STATION_STEP_MM = 100;
/** Where a stub may leave its branch, either side of its spigot along the branch (mm). */
const STUB_SHIFTS_MM = [0, 200, -200, 400, -400, 600, -600, 800, -800];
/** Where a rigid branch may, and how much flexible it leaves (mm). */
const BRANCH_SHIFTS_MM = [0, 300, -300];
const RUNOUT_LEFT_MM = [800, 600, 1000, 1200];
/** Past a packaged unit's connection, the straight the probe of its start is drawn (mm: past any elbow and transition). */
const START_PROBE_MM = 20_000;
/** A path's going away kept this much inside the checker's rule (the builder moves a take-off a little; mm). */
const AWAY_OWN_MM = 290;
const AWAY_PATH_MM = 590;
/** Where diffusers may double back (allowDoublingBack): what each that does weighs, more than any layout costs. */
const DOUBLE_BACK_WEIGHT = 1e6;
/**
 * ... and what that search is kept to (it takes seconds where the other takes tenths: the user's Open Space of 60
 * diffusers 21 s a design without these): a branch hangs this many at most, on the deepest height only, off these mains.
 */
const RELAXED_BRANCH_MOST = 8;
const RELAXED_LINES_TRIED = 0;
const RELAXED_SPLITS_TRIED = 1;
/** ... and keeps this many ways for a diffuser off a branch (of HOOKS_KEPT). */
const RELAXED_HOOKS_KEPT = 5;
/** The ways kept for one diffuser on one branch: of those off it, and of those at its end. */
const HOOKS_KEPT = 7;
const END_HOOKS_KEPT = 2;
/** Mains tried: this many lines along the axis beside the axis itself, and splits across it. */
const LINES_TRIED = 8;
const SPLITS_TRIED = 3;
const LINE_STEP_MM = 100;
const LINES_APART_MM = 600;
/** Layouts handed on to be built and checked. */
const LAYOUTS_KEPT = 8;
/**
 * A runout chosen inside the planner's rules by this much, its length and its bend: the builder moves take-offs to
 * whole millimetres and between their neighbours' windows (mm).
 */
const RUNOUT_SPARE_LENGTH_MM = 50;
const RUNOUT_SPARE_RADIUS_MM = 5;
/**
 * A runout's shape is drawn to this from its spigot, once for every diffuser it fits (mm). Only to rank by: what is
 * built is checked on its own curve.
 */
const RUNOUT_STEP_MM = 10;

export interface LayoutSearchOptions {
  shape: 'rect' | 'round' | 'rectangular';
  /** The rule the sections are sized by. */
  basis: DuctSystemSizing;
  unitAirflowM3h: number;
  /** The straight the fan's outlet wants, and what a shorter one costs (Pa). */
  fanOutletMm: number;
  shortOutletPenaltyPa: number;
  deadline: number;
  /** How much of the search is done, 0 to 1. */
  onProgress?: (done: number) => void;
  /**
   * Where no layout reaches every diffuser without doubling back: those that double back are searched too, each
   * weighing more than any layout costs (DOUBLE_BACK_WEIGHT: so the fewest of them first, the cheapest of those), on
   * fewer mains and branches (RELAXED_*), which keeps that search to seconds.
   */
  allowDoublingBack?: boolean;
  /** What an earlier search of the same service worked out (its result's `worked`): its runouts and ways are reused. */
  reuse?: LayoutSearchWork;
  /**
   * Diffusers hung as the tree router hangs them, where the search stands in for its tree (a service it designs): in a
   * system rectangular throughout, by the project's branch ends (rectangularBranchEnd). A square-to-round before every
   * runout: no round side collar (spin-in) on a rectangular branch, each diffuser on a short rigid stub or at a
   * branch's end. Or a round side collar of a capped branch for every runout: no square-to-round.
   */
  routerTakeOffs?: boolean;
}

/** What a search worked out that depends on the places alone, for another search of the same service. */
export interface LayoutSearchWork {
  readonly shared: unknown;
}

/** A layout found, to be built. */
export interface SearchedLayout {
  design: ServiceDesign;
  modelCost: number;
  /** Its diffusers that double back (allowDoublingBack), and what it is searched in the order of: those, then cost. */
  doublingBack: number;
  searchCost: number;
  /** Its main's kind: along the collar's axis (or beside it), or across it. The model is out differently for each. */
  main: 'along' | 'across';
  /**
   * The best on the same main without the places these terminals hang at in it: a build found them at fault. A place
   * at a branch's end takes every end with it (they differ only in the straight left for the same fitting), and one
   * found at fault again takes that way of hanging. All so learnt stays out. Null: none is new, or none is left.
   */
  again(terminalIds: readonly string[]): SearchedLayout | null;
}

export interface LayoutSearchResult {
  /** The best layouts found, cheapest on the model first (none where the time ran out). */
  layouts: SearchedLayout[];
  timeLimited: boolean;
  /** What it worked out, for another search of the service (null: it stopped before any). */
  worked: LayoutSearchWork | null;
}

const add = (a: Point2D, b: Point2D, k = 1): Point2D => ({ x: a.x + b.x * k, y: a.y + b.y * k });
const dot = (a: Point2D, b: Point2D) => a.x * b.x + a.y * b.y;
const minus = (a: Point2D, b: Point2D): Point2D => ({ x: a.x - b.x, y: a.y - b.y });
const lengthOf = (points: readonly Point2D[]) => points.slice(1).reduce((sum, point, index) => sum + Math.hypot(point.x - points[index]!.x, point.y - points[index]!.y), 0);

/**
 * How far a polyline goes away from `target` before it comes back, exactly (ductRouteShape's awayAndBack samples it):
 * along a straight the distance is convex, so its least is at the foot and its most at an end.
 */
function awayMm(points: readonly Point2D[], target: Point2D): number {
  let least = Infinity;
  let worst = 0;
  const see = (x: number, y: number) => {
    const distance = Math.hypot(x - target.x, y - target.y);
    least = Math.min(least, distance);
    worst = Math.max(worst, distance - least);
  };
  for (let index = 1; index < points.length; index += 1) {
    const a = points[index - 1]!;
    const b = points[index]!;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const squared = dx * dx + dy * dy;
    if (squared < 1e-9) continue;
    const t = Math.max(0, Math.min(1, ((target.x - a.x) * dx + (target.y - a.y) * dy) / squared));
    see(a.x, a.y);
    see(a.x + t * dx, a.y + t * dy);
    see(b.x, b.y);
  }
  return worst;
}

// ---- What is searched on ----

/** A main's line: where its stations start, the way it goes, and how the air gets to there from the collar. */
interface MainLine {
  origin: Point2D;
  dir: Point2D;
  across: Point2D;
  /** The run's corners before the origin (none: it starts there). */
  lead: Point2D[];
  /** The air's whole way from the collar to the origin. */
  upstream: Point2D[];
  /** The first station a take-off may stand at. */
  firstMm: number;
  members: number[];
}

/** One way a diffuser hangs on a branch. */
interface Hook {
  terminal: TerminalCtx;
  index: number;
  kind: 'stub' | 'branch' | 'end';
  /** How far out along the branch it leaves it (its end: how far out the branch ends). */
  out: number;
  /** Which way along the main it leaves the branch (0: the branch's end). */
  way: 1 | -1 | 0;
  /** Where its rigid duct ends. */
  end: Point2D;
  cost: number;
  windowMm: number;
  /** Past it to the branch's cap, as its last: room for that end's hanger. */
  tailMm: number;
  /** DOUBLE_BACK_WEIGHT where its air's way doubles back (allowDoublingBack), in its cost; else 0. */
  penalty: number;
  /** Where it leaves the branch's centre line, and the way it leaves (a flexible stub's, checked as built: stubFits). */
  centre: Point2D;
  outDir: Point2D;
}

/** A branch as found for the diffusers it serves. */
interface Branch {
  side: 1 | -1;
  station: number;
  /** Its diffusers: from..to of its side's order along the main. */
  from: number;
  to: number;
  flow: number;
  hooks: Hook[];
  endsOnTerminal: boolean;
  /** The branch itself (not what joins it to the main). */
  cost: number;
}

interface Found {
  line: MainLine;
  /** Past the last take-off to the main's cap, where it ends in one. */
  capTailMm: number;
  branches: Branch[];
  ending: MainEnding;
  cost: number;
}

type Runout = { cost: number; world: Array<{ x: number; y: number; z: number }>; local: Point2D[]; radiusMm: number } | null;
/** A runout's shape from its spigot's lip, and its length: the same for every spigot alike (null: none does). */
type RunoutShape = { lengthMm: number; radiusMm: number; world: Array<{ x: number; y: number; z: number }>; local: Point2D[] } | null;

/** A way a diffuser may hang on a branch at one place on the plan, whichever main's that branch is. */
interface Way {
  spigot: TerminalCtx;
  index: number;
  kind: Hook['kind'];
  way: Hook['way'];
  /** Where it leaves the branch, and that measured along the branch's direction from the collar's frame. */
  centre: Point2D;
  outAt: number;
  end: Point2D;
  cost: number;
  windowMm: number;
  tailMm: number;
  /** How far back toward the main its runout comes where it is at the ducts' level, measured as `outAt` is. */
  backTo: number;
}

/** What every main and height tried shares. */
interface Shared {
  /** The room every duct keeps inside (world outline), where there is one to keep to (layoutBounds.ts). */
  room: readonly Point2D[] | null;
  /** The way from the unit's own collar to where every layout starts (a packaged unit's connection; else none). */
  lead: Point2D[];
  /** The terminals that way alone doubles back to (layoutChoice.ts): judged from where the layouts start. */
  forced: ReadonlySet<string>;
  /** The half of a typical branch (the builder finds each stub's own place on the branch as built). */
  branchHalfMm: number;
  /** Each spigot's runouts as they lie on the plan (clear of what is there). */
  runouts: Map<TerminalCtx, Map<number, Runout>>;
  /** The shapes, by what they depend on (the spigot's neck, level and way in). */
  shapes: Map<string, Map<number, RunoutShape>>;
  shapesOf: Map<TerminalCtx, Map<number, RunoutShape>>;
  /** Each height's ways (waysAt): a way depends on its place and the height the branch may take (its sections). */
  waysByHeight: Map<number, Map<number, Way[]>>;
}

/** A section as a number (a square and a round of one width are two). */
const legCode = (leg: DuctLeg) => (Math.round(leg.widthMm) * 5000 + Math.round(leg.heightMm)) * 2 + (isRoundLeg(leg) ? 1 : 0);

class LayoutModel {
  readonly model: SizingModel;
  readonly zMin: number;
  readonly zMax: number;
  readonly behind: ReadonlySet<string>;
  readonly stubMm: number;
  /** The straight a hanger needs past a take-off before a cap: clear of the take-off and of the joint at each end. */
  readonly hangerRoomMm: number;
  readonly ways: Map<number, Way[]>;
  private readonly legs = new Map<number, DuctLeg | null>();
  private readonly tallLegs = new Map<number, DuctLeg | null>();
  private readonly metre = new Map<number, number>();
  private readonly changes = new Map<number, number>();
  /** Each hook's verdict on each section it may be taken off (hookFits). */
  private readonly hookChecks = new WeakMap<Hook, Map<number, boolean>>();
  /** The ways a diffuser may not hang here (LayoutSearchOptions.routerTakeOffs); null: every way. */
  readonly barredKinds: ReadonlySet<Way['kind']> | null;

  constructor(readonly ctx: ServiceCtx, readonly options: LayoutSearchOptions, readonly heightMm: number, readonly shared: Shared) {
    this.model = new SizingModel(ctx, options.shape, options.unitAirflowM3h);
    this.zMin = ctx.bottomZ - this.model.insulationMm;
    this.zMax = ctx.bottomZ + heightMm + this.model.insulationMm;
    this.behind = ctx.behindCollar ?? new Set([ctx.unitId]);
    this.stubMm = branchStubMm(ctx.settings);
    this.hangerRoomMm = 2 * ctx.settings.hangerJointClearanceMm + 100;
    this.barredKinds = options.routerTakeOffs && options.shape === 'rectangular'
      ? new Set<Way['kind']>(ctx.settings.rectangularBranchEnd === 'end-cap-collar' ? ['end', 'branch'] : ['stub'])
      : null;
    let ways = shared.waysByHeight.get(heightMm);
    if (!ways) shared.waysByHeight.set(heightMm, (ways = new Map()));
    this.ways = ways;
  }

  /**
   * The section for a flow (null: none in the void): `serves` two or more, the trunk's limits. The main keeps one height
   * through it (`main`); a branch takes the height that costs least, up to the main's.
   */
  leg(flowM3h: number, serves: number, neckMm = 0, main = false): DuctLeg | null {
    const single = serves < 2;
    const key = Math.round(flowM3h) * 16384 + (main ? 16383 : single ? Math.min(16381, Math.round(neckMm)) : 16382);
    let found = this.legs.get(key);
    if (found !== undefined) return found;
    const part: DuctSizingPart = single ? 'branch' : 'trunk';
    const limits = basisLimits(this.options.basis, part);
    if (this.options.shape === 'round' || (single && !main && this.options.shape === 'rect')) {
      const size = sizeRound(flowM3h, limits, this.model.roundSizesMm, { minimumMm: neckMm });
      const round = { widthMm: size, heightMm: size, diameterMm: size };
      found = size <= this.ctx.maxHeightMm + 0.5 || size === neckMm ? round : null;
    } else {
      const step = this.model.rectStepMm;
      // (A branch of one no flatter than the step down to its neck takes: 50 mm over its flat bottom.)
      const least = main ? this.heightMm : Math.min(this.heightMm, Math.ceil(Math.max(150, single ? neckMm - 50 : 0) / step - 1e-9) * step);
      found = null;
      for (let height = least; height <= this.heightMm + 1e-6; height += step) {
        const size = sizeRectangular(flowM3h, height, limits, { stepMm: step, minWidthMm: height, maxHeightMm: height });
        if (size.capped) continue;
        const leg = { widthMm: size.widthMm, heightMm: size.heightMm };
        if (!found || this.perMm(leg) < this.perMm(found) - 1e-9) found = leg;
      }
    }
    this.legs.set(key, found);
    return found;
  }

  /**
   * A rectangular branch's section at least `leastMm` tall, for its flow: the cheapest from there up to the main's height
   * (null: none in the void; a round branch, or one already that tall, as `leg` gives it). Its take-offs then fit where
   * the branch's own cheapest height would not take them: a spin-in collar needs its neck and 50 mm, a rectangular stub
   * no taller than the branch. Only as tall as they need, as the builder sizes it (the main's height priced a 2,124 m³/h
   * branch at 600 × 600 in the 18 November hall, and the rigid way it then chose could not be built). Heights never rise
   * along a run, so a branch that needs the height somewhere has it from its start.
   */
  tallLeg(flowM3h: number, serves: number, neckMm: number, leastMm: number): DuctLeg | null {
    const plain = this.leg(flowM3h, serves, neckMm);
    if (!plain || isRoundLeg(plain) || plain.heightMm >= leastMm - 0.5) return plain;
    const step = this.model.rectStepMm;
    const least = Math.min(this.heightMm, Math.ceil(leastMm / step - 1e-9) * step);
    const key = (Math.round(flowM3h) * 2 + (serves < 2 ? 1 : 0)) * 8192 + Math.round(least);
    let found = this.tallLegs.get(key);
    if (found === undefined) {
      const limits = basisLimits(this.options.basis, serves < 2 ? 'branch' : 'trunk');
      found = null;
      for (let height = least; height <= this.heightMm + 1e-6; height += step) {
        const size = sizeRectangular(flowM3h, height, limits, { stepMm: step, minWidthMm: height, maxHeightMm: height });
        if (size.capped) continue;
        const leg = { widthMm: size.widthMm, heightMm: size.heightMm };
        if (!found || this.perMm(leg) < this.perMm(found) - 1e-9) found = leg;
      }
      this.tallLegs.set(key, found);
    }
    return found;
  }

  /** The height a branch needs to take a diffuser's every way: its neck's spin-in collar, or its own rigid section. */
  takeOffHeightMm(neckMm: number, airflowM3h: number): number {
    const own = this.leg(airflowM3h, 1, neckMm);
    const rigid = !own ? 0 : isRoundLeg(own) ? own.diameterMm! + 50 : own.heightMm;
    return Math.max(neckMm + 50, rigid);
  }

  /**
   * Whether a diffuser hung by `hook` is made off a branch of section `leg` as the builder makes it (the search's own
   * checks assume a typical branch: the user's room of 1 December, where every main across the collar failed as built).
   * A flexible stub: a take-off the section takes, and its runout as SizingModel.stubRunoutFits checks it (its bends,
   * length and turn from the section's own side, its path clear and on its own side). A short rigid branch: a take-off
   * the section takes, and the straight its fittings need once the section's width is known. A branch's end takes no
   * take-off; a round branch keeps the search's checks.
   */
  hookFits(hook: Hook, leg: DuctLeg): boolean {
    if (hook.kind === 'end' || isRoundLeg(leg)) return true;
    let byLeg = this.hookChecks.get(hook);
    if (!byLeg) this.hookChecks.set(hook, (byLeg = new Map()));
    const key = legCode(leg);
    let fits = byLeg.get(key);
    if (fits === undefined) {
      fits = hook.kind === 'stub' ? this.stubFits(hook, leg) : this.rigidFits(hook, leg);
      byLeg.set(key, fits);
    }
    return fits;
  }

  private stubFits(hook: Hook, leg: DuctLeg): boolean {
    const neck = hook.terminal.neck;
    // (The take-offs a round collar has off a rectangular section: sizingDp's tapStyles.)
    const styles: DuctTapStyle[] = [];
    if (neck + 50 <= leg.heightMm + 0.5) styles.push('spin-in');
    if (neck + this.ctx.settings.conicalFlareMm + 20 <= leg.heightMm + 0.5) styles.push('conical');
    return styles.some((style) => this.model.stubRunoutFits(hook.centre, hook.outDir, leg, style, hook.terminal, this.ctx.bottomZ));
  }

  private rigidFits(hook: Hook, leg: DuctLeg): boolean {
    const own = this.leg(hook.terminal.airflowM3h, 1, hook.terminal.neck);
    if (!own) return false;
    const takes = isRoundLeg(own) ? own.diameterMm! + 50 <= leg.heightMm + 0.5 : own.heightMm <= leg.heightMm + 0.5;
    if (!takes) return false;
    // From the section's side wall to where its rigid duct ends: its collar, damper and end fittings, as waysAt asks.
    const rigid = Math.hypot(hook.end.x - hook.centre.x, hook.end.y - hook.centre.y) - leg.widthMm / 2;
    return rigid >= this.stubMm + 100 + this.model.endStraightMm(own, hook.terminal.neck) + 100 - 1e-6;
  }

  perMm(leg: DuctLeg): number {
    const key = legCode(leg);
    let price = this.metre.get(key);
    if (price === undefined) this.metre.set(key, (price = this.model.costPerMetre(leg) / 1000));
    return price;
  }

  /** A change of section's fitting (its price has no flow in it: only its loss has). */
  change(from: DuctLeg, to: DuctLeg, flowM3h: number): number {
    const a = legCode(from);
    const b = legCode(to);
    if (a === b) return 0;
    const key = a * 1e8 + b;
    let price = this.changes.get(key);
    if (price === undefined) this.changes.set(key, (price = this.model.transition(from, to, flowM3h).cost));
    return price;
  }

  /** Half a section as it is routed (the clearance comes on top). */
  halfOf(leg: DuctLeg): number {
    return leg.widthMm / 2 + this.model.skinMm;
  }

  blocked(a: Point2D, b: Point2D, halfMm: number, own?: string): boolean {
    return segmentBlocked(this.ctx, a, b, halfMm + ROUTE_CLEARANCE_MM, this.zMin, this.zMax, this.behind, undefined, own)
      || this.leaves(a, b, halfMm + ROUTE_CLEARANCE_MM);
  }

  /** Whether a duct of that half from a to b (the collar's frame) would lie outside the room. */
  leaves(a: Point2D, b: Point2D, halfMm: number): boolean {
    const { room } = this.shared;
    if (!room) return false;
    const along = Math.hypot(b.x - a.x, b.y - a.y);
    const across = along > 1e-6 ? { x: -(b.y - a.y) / along, y: (b.x - a.x) / along } : { x: 0, y: 1 };
    const corners = [add(a, across, halfMm), add(a, across, -halfMm), add(b, across, halfMm), add(b, across, -halfMm)];
    return !insideOutline(corners.map((corner) => toWorld(this.ctx.frame, corner)), room);
  }

  /** Whether a fitting turning a duct of that half at `corner`, going along `dir`, would (its outer corner). */
  turnLeaves(corner: Point2D, dir: Point2D, halfMm: number): boolean {
    return this.leaves(corner, add(corner, dir, halfMm), halfMm);
  }
}

// ---- How a diffuser may hang ----

/** A direction along an axis as a number, 0..3. */
const directionCode = (direction: Point2D) => (Math.abs(direction.x) >= Math.abs(direction.y) ? (direction.x >= 0 ? 0 : 1) : (direction.y >= 0 ? 2 : 3));

/** A terminal hung at a place: where its rigid duct ends, to the millimetre (its spigot's side goes with it). */
const placeKey = (terminalId: string, end: Point2D) => `${terminalId}|${Math.round(end.x)},${Math.round(end.y)}`;
/** Every place a terminal may hang at one way. */
const wayKey = (terminalId: string, kind: Hook['kind'], way: Hook['way']) => `${terminalId}|${kind}|${way}`;

/** The shapes of the runouts into spigots like this one. */
function shapesInto(m: LayoutModel, spigot: TerminalCtx): Map<number, RunoutShape> {
  let shapes = m.shared.shapesOf.get(spigot);
  if (shapes) return shapes;
  const into = portEntryDirection(spigot.port);
  const alike = `${spigot.neck}|${spigot.port.lip.z}|${into.x},${into.y},${into.z}`;
  shapes = m.shared.shapes.get(alike);
  if (!shapes) m.shared.shapes.set(alike, (shapes = new Map()));
  m.shared.shapesOf.set(spigot, shapes);
  return shapes;
}

/**
 * The runout from a rigid end into a spigot, where the planner's rules pass it (null otherwise). Its curve depends only
 * on where it starts from the lip, so each shape is drawn once (to RUNOUT_STEP_MM) and moved; what is in its way is
 * looked at where it lies.
 */
function runoutFrom(m: LayoutModel, end: Point2D, out: Point2D, spigot: TerminalCtx): Runout {
  const fromX = Math.round((end.x - spigot.lip.x) / RUNOUT_STEP_MM);
  const fromY = Math.round((end.y - spigot.lip.y) / RUNOUT_STEP_MM);
  const key = ((fromX + 32768) * 65536 + fromY + 32768) * 4 + directionCode(out);
  let placed = m.shared.runouts.get(spigot);
  if (!placed) m.shared.runouts.set(spigot, (placed = new Map()));
  let found = placed.get(key);
  if (found !== undefined) return found;
  const shapes = shapesInto(m, spigot);
  let shape = shapes.get(key);
  if (shape === undefined) {
    shape = null;
    const from = { x: spigot.lip.x + fromX * RUNOUT_STEP_MM, y: spigot.lip.y + fromY * RUNOUT_STEP_MM };
    const fit = flexFit(m.ctx, from, out, m.ctx.bottomZ, spigot);
    const spare = { ...fit, radiusMm: fit.radiusMm - RUNOUT_SPARE_RADIUS_MM, lengthMm: fit.lengthMm + RUNOUT_SPARE_LENGTH_MM };
    if (flexOk(spare, spigot, m.ctx.settings)) {
      const lip = spigot.port.lip;
      const { points, radiusMm } = runoutPath(m.ctx, from, out, m.ctx.bottomZ, spigot);
      shape = {
        lengthMm: fit.lengthMm, radiusMm,
        world: m.model.flexRunoutCurve(from, out, spigot).points.map((point) => ({ x: point.x - lip.x, y: point.y - lip.y, z: point.z - lip.z })),
        local: points.map((point) => minus(point, spigot.lip)),
      };
    }
    shapes.set(key, shape);
  }
  found = null;
  if (shape) {
    const lip = spigot.port.lip;
    const world = shape.world.map((point) => ({ x: point.x + lip.x, y: point.y + lip.y, z: point.z + lip.z }));
    if (runoutClear(m.ctx, world, spigot) && (!m.shared.room || runoutInside(world, shape.radiusMm, m.shared.room))) {
      found = { cost: m.model.flex(spigot.neck, spigot.airflowM3h, shape.lengthMm).cost, radiusMm: shape.radiusMm,
        local: shape.local.map((point) => add(point, spigot.lip)), world };
    }
  }
  placed.set(key, found);
  return found;
}

/**
 * Whether a runout can do at all, before it is drawn: no further than its longest, not set off away from the inlet it
 * ends in (over a right angle in plan: flexOk refuses it), and not fed from behind the inlet's face.
 */
function runoutMayDo(m: LayoutModel, end: Point2D, out: Point2D, feed: Point2D, spigot: TerminalCtx): boolean {
  const dx = end.x - spigot.lip.x;
  const dy = end.y - spigot.lip.y;
  const longest = m.ctx.settings.flexMaxLengthMm;
  if (dx * dx + dy * dy > longest * longest) return false;
  if (spigot.port.vertical) return true;
  if (dot(out, spigot.normal) > 0.1) return false;
  return -dot(minus(feed, spigot.lip), spigot.normal) <= approachBehindLimitMm(spigot.port) + 1;
}

/** Whether it comes at the inlet from in front, fed from `feed` (the terminal approach rule). */
function comesInFront(m: LayoutModel, runout: NonNullable<Runout>, feed: Point2D, spigot: TerminalCtx): boolean {
  if (spigot.port.vertical) return true;
  const approach = terminalApproach(spigot.port, toWorld(m.ctx.frame, feed), runout.world);
  return !approach || (approach.behindMm <= approachBehindLimitMm(spigot.port) && approach.passMm <= approachPassLimitMm(spigot.port));
}

/** The least along `u` of a runout where it is as high as the ducts (its radius taken off): what a duct there would meet. */
function backToward(m: LayoutModel, runout: NonNullable<Runout>, u: Point2D): number {
  let least = Infinity;
  for (let k = 0; k < runout.local.length; k += 1) {
    if (runout.world[k]!.z + runout.radiusMm <= m.zMin) continue;
    least = Math.min(least, dot(runout.local[k]!, u) - runout.radiusMm);
  }
  return least;
}

/**
 * Every way terminal `index` may hang on a branch going out along `u` from `at` along `dir` (both measured in the
 * collar's frame): what depends on that place alone, so every main whose branch stands there shares it.
 */
function waysAt(m: LayoutModel, dir: Point2D, u: Point2D, at: number, index: number): Way[] {
  const key = (Math.round(at) + 1048576) * 8 * m.ctx.terminals.length
    + (directionCode(dir) * 2 + (dot(legNormal(dir), u) > 0 ? 1 : 0)) * m.ctx.terminals.length + index;
  let ways = m.ways.get(key);
  if (ways) return ways;
  ways = [];
  m.ways.set(key, ways);
  const placed = m.ctx.terminals[index]!;
  const half = m.shared.branchHalfMm;
  const onBranch = (outAt: number) => ({ x: dir.x * at + u.x * outAt, y: dir.y * at + u.y * outAt });
  for (const spigot of placed.variants?.length ? placed.variants : [placed]) {
    const along = dot(spigot.lip, dir) - at;
    const outward = dot(spigot.lip, u);
    const neck = { widthMm: spigot.neck, heightMm: spigot.neck, diameterMm: spigot.neck };
    const own = m.leg(spigot.airflowM3h, 1, spigot.neck);
    const parent = { widthMm: 2 * half, heightMm: m.heightMm };
    for (const way of [1, -1] as const) {
      const gap = along * way;
      if (gap <= 0) continue;
      const out = { x: dir.x * way, y: dir.y * way };
      const reachStub = half + m.stubMm;
      if (gap - reachStub < m.ctx.settings.flexMaxLengthMm) {
        const windowMm = m.model.tapWindowHalfMm('spin-in', neck, parent);
        let takeOff = -1;
        for (const shift of STUB_SHIFTS_MM) {
          const centre = onBranch(outward + shift);
          const end = add(centre, out, reachStub);
          const feed = add(centre, out, half);
          if (!runoutMayDo(m, end, out, feed, spigot) || awayMm([centre, end, spigot.lip], spigot.lip) > AWAY_OWN_MM) continue;
          const runout = runoutFrom(m, end, out, spigot);
          if (!runout || !comesInFront(m, runout, feed, spigot)) continue;
          // (The curve stays on its own side of the branch, as the builder asks.)
          const clearOf = dot(centre, out) + half + m.model.insulationMm + runout.radiusMm;
          if (runout.local.some((point) => dot(point, out) < clearOf)) continue;
          if (m.blocked(feed, end, spigot.neck / 2, placed.element.id)) continue;
          if (takeOff < 0) takeOff = m.model.tee('spin-in', neck, spigot.airflowM3h, parent, 0).cost;
          ways.push({ spigot, index, kind: 'stub', way, centre, outAt: outward + shift, end, cost: takeOff + runout.cost, windowMm, tailMm: windowMm + m.hangerRoomMm,
            backTo: backToward(m, runout, u) });
        }
      }
      if (!own) continue;
      const endStraight = m.model.endStraightMm(own, spigot.neck);
      const rigidLeast = m.stubMm + 100 + endStraight + 100;
      if (gap - half - rigidLeast < Math.min(...RUNOUT_LEFT_MM)) continue;
      const style = isRoundLeg(own) ? 'spin-in' as const : 'shoe-45' as const;
      const windowMm = m.model.tapWindowHalfMm(style, own, parent);
      for (const shift of BRANCH_SHIFTS_MM) {
        const centre = onBranch(outward + shift);
        const feed = add(centre, out, half);
        for (const left of RUNOUT_LEFT_MM) {
          const rigid = gap - left - half;
          if (rigid < rigidLeast) continue;
          const end = add(centre, out, half + rigid);
          if (!runoutMayDo(m, end, out, feed, spigot) || awayMm([centre, end, spigot.lip], spigot.lip) > AWAY_OWN_MM) continue;
          const runout = runoutFrom(m, end, out, spigot);
          if (!runout || !comesInFront(m, runout, feed, spigot)) continue;
          if (m.blocked(feed, end, m.halfOf(own), placed.element.id)) continue;
          ways.push({ spigot, index, kind: 'branch', way, centre, outAt: outward + shift, end, windowMm, tailMm: windowMm + m.hangerRoomMm,
            backTo: backToward(m, runout, u),
            cost: m.model.tee(style, own, spigot.airflowM3h, parent, 0).cost + m.perMm(own) * rigid + m.change(own, neck, spigot.airflowM3h) + runout.cost });
          break;
        }
      }
    }
    // The branch's own end: it runs on at its spigot, and the runout takes the rest.
    if (!own || Math.abs(along) > m.ctx.settings.flexMaxLengthMm) continue;
    const endStraight = m.model.endStraightMm(own, spigot.neck);
    // (Every length of runout: the branch's programme, or a build's finding, may want a nearer end.)
    for (const left of RUNOUT_LEFT_MM) {
      const end = onBranch(outward - left);
      const feed = onBranch(outward - left - endStraight);
      if (!runoutMayDo(m, end, u, feed, spigot)) continue;
      const runout = runoutFrom(m, end, u, spigot);
      if (!runout || !comesInFront(m, runout, feed, spigot)) continue;
      ways.push({ spigot, index, kind: 'end', way: 0, centre: end, outAt: outward - left, end, windowMm: endStraight + 100, tailMm: 0,
        backTo: backToward(m, runout, u),
        cost: m.change(own, neck, spigot.airflowM3h) + runout.cost });
    }
  }
  ways.sort((a, b) => a.cost - b.cost || a.outAt - b.outAt);
  return ways;
}

/**
 * The ways terminal `index` may hang on `line`'s branch at `station` to `side`: that place's, those out on that side
 * past the main's room, whose runout stays clear of the main, and whose air's whole way from the unit's collar
 * doesn't double back (from where the layouts start, for one the way to there alone does).
 */
function hooksAt(
  m: LayoutModel, line: MainLine, station: number, side: 1 | -1, index: number, clearFromMm: number, mainHalfMm: number, barred: ReadonlySet<string>,
): Hook[] {
  const u = { x: line.across.x * side, y: line.across.y * side };
  const ways = waysAt(m, line.dir, u, dot(line.origin, line.dir) + station, index);
  if (!ways.length) return [];
  const origin = dot(line.origin, u);
  // (The main's body, its insulation whole: what a runout may not come back into.)
  const mainBodyMm = mainHalfMm + m.model.insulationMm - m.model.skinMm;
  const joint = add(line.origin, line.dir, station);
  const before = [...(m.shared.forced.has(m.ctx.terminals[index]!.element.id) ? [] : m.shared.lead), ...line.upstream, line.origin, joint];
  // A few that differ in where they stand: the cheapest of each place (they come cheapest first). Where diffusers may
  // double back, those that don't come first, however dear.
  const relaxed = Boolean(m.options.allowDoublingBack);
  const hooksKept = relaxed ? RELAXED_HOOKS_KEPT : HOOKS_KEPT;
  const doubles = (way: Way) => awayMm([...before, way.centre, way.end, way.spigot.lip], way.spigot.lip) > AWAY_PATH_MM;
  const ordered = relaxed
    ? ways.map((way) => ({ way, penalty: doubles(way) ? DOUBLE_BACK_WEIGHT : 0 })).sort((a, b) => a.penalty - b.penalty)
    : ways.map((way) => ({ way, penalty: 0 }));
  const kept: Hook[] = [];
  let ends = 0;
  let others = 0;
  for (const { way, penalty } of ordered) {
    if (m.barredKinds?.has(way.kind)) continue;
    const atEnd = way.kind === 'end';
    if (atEnd ? ends >= END_HOOKS_KEPT : others >= hooksKept) continue;
    const out = way.outAt - origin;
    if (out - way.windowMm < clearFromMm || way.backTo - origin < mainBodyMm) continue;
    if (kept.some((other) => other.kind === way.kind && other.way === way.way && Math.abs(other.out - out) < 150)) continue;
    if (barred.size && (barred.has(placeKey(way.spigot.element.id, way.end)) || barred.has(wayKey(way.spigot.element.id, way.kind, way.way)))) continue;
    if (!relaxed && doubles(way)) continue;
    kept.push({
      terminal: way.spigot, index, kind: way.kind, way: way.way, out, end: way.end, cost: way.cost + penalty, windowMm: way.windowMm, tailMm: way.tailMm,
      penalty, centre: way.centre, outDir: { x: line.dir.x * way.way, y: line.dir.y * way.way },
    });
    if (atEnd) ends += 1;
    else others += 1;
    if (ends >= END_HOOKS_KEPT && others >= hooksKept) break;
  }
  return kept;
}

// ---- A branch ----

/** A diffuser as a branch's programme reads it. */
interface Hanging {
  flow: number;
  neck: number;
  outward: number;
  hooks: readonly Hook[];
  ways: readonly BranchWay[];
}

/** A branch's sections, from the main out: each stretch carries the diffusers from its own out (null: one fits none). */
function branchSections(
  m: LayoutModel, ordered: readonly Hanging[], legOf: (flowM3h: number, serves: number, neckMm: number) => DuctLeg | null,
): DuctLeg[] | null {
  let carried = 0;
  for (const entry of ordered) carried += entry.flow;
  const legs: DuctLeg[] = [];
  for (let k = 0; k < ordered.length; k += 1) {
    const leg = legOf(carried, ordered.length - k, ordered[k]!.neck);
    if (!leg) return null;
    legs.push(leg);
    carried -= ordered[k]!.flow;
  }
  return legs;
}

/**
 * The cheapest branch on the given sections by the branch's programme, each diffuser hung only in the ways its stretch's
 * section takes as built (LayoutModel.hookFits); null: none fits. `refused`: some way was left out for its section.
 */
function branchOn(
  m: LayoutModel, ordered: readonly Hanging[], legs: readonly DuctLeg[], clearFromMm: number, reachOf: (leg: DuctLeg) => number,
): { cost: number; hooks: Hook[]; endsOnTerminal: boolean; refused: boolean } | null {
  let carried = 0;
  for (const entry of ordered) carried += entry.flow;
  const perMm: number[] = [];
  const stepCost: number[] = [];
  const ways: Array<readonly BranchWay[]> = [];
  const hooks: Array<readonly Hook[]> = [];
  let refused = false;
  for (let k = 0; k < ordered.length; k += 1) {
    const leg = legs[k]!;
    stepCost.push(k ? m.change(legs[k - 1]!, leg, carried) : 0);
    perMm.push(m.perMm(leg));
    carried -= ordered[k]!.flow;
    const here = ordered[k]!;
    const kept = here.hooks.filter((hook) => m.hookFits(hook, leg));
    if (kept.length < here.hooks.length) refused = true;
    if (!kept.length) return { cost: Infinity, hooks: [], endsOnTerminal: false, refused };
    let keptWays = kept.length === here.hooks.length ? here.ways : kept.map((hook) => here.ways[here.hooks.indexOf(hook)]!);
    // The branch's end: the straight before it holds the fitting down to the neck from the section that reaches it (a
    // taller one's is longer, and dearer than the diffuser's own section's the way was priced with), and where no
    // reducer fits before it (the builder's rule: the larger section carries on) that is the stretch before's.
    if (k === ordered.length - 1 && kept.some((hook) => hook.kind === 'end')) {
      const neckLeg = { widthMm: here.neck, heightMm: here.neck, diameterMm: here.neck };
      const own = m.leg(here.flow, 1, here.neck);
      const dearer = own && legCode(own) !== legCode(leg) ? m.change(leg, neckLeg, here.flow) - m.change(own, neckLeg, here.flow) : 0;
      const carriedOn = Math.max(m.model.endStraightMm(leg, here.neck), k > 0 ? m.model.endStraightMm(legs[k - 1]!, here.neck) : 0) + 100;
      keptWays = keptWays.map((way, w) => (kept[w]!.kind !== 'end' ? way
        : { ...way, window: Math.max(way.window, carriedOn), cost: way.cost + Math.max(0, dearer) }));
    }
    ways.push(keptWays);
    hooks.push(kept);
  }
  const best = bestBranchWays({ ways, clearFrom: clearFromMm, reach: reachOf(legs[0]!), perMm, stepCost, capCost: m.model.capCost(legs[legs.length - 1]!) });
  if (!best) return { cost: Infinity, hooks: [], endsOnTerminal: false, refused };
  const picked = best.picks.map((pick, k) => hooks[k]![pick]!);
  return { cost: best.cost, hooks: picked, endsOnTerminal: picked[picked.length - 1]!.kind === 'end', refused };
}

/**
 * The cheapest branch for its diffusers (in their order out from the main), by the branch's programme; null: none fits.
 * On its own cheapest sections, each diffuser hung only as those sections take it; where they refuse a way, also on
 * sections as tall as its diffusers' take-offs need (LayoutModel.tallLeg), which take more: whichever costs less.
 */
function bestBranch(
  m: LayoutModel,
  ordered: readonly Hanging[],
  clearFromMm: number,
  reachOf: (leg: DuctLeg) => number,
): { cost: number; hooks: Hook[]; endsOnTerminal: boolean } | null {
  const plain = branchSections(m, ordered, (flow, serves, neck) => m.leg(flow, serves, neck));
  if (!plain) return null;
  const own = branchOn(m, ordered, plain, clearFromMm, reachOf);
  let best = own && Number.isFinite(own.cost) ? own : null;
  if (own?.refused) {
    let need = 0;
    for (const entry of ordered) need = Math.max(need, m.takeOffHeightMm(entry.neck, entry.flow));
    const tall = branchSections(m, ordered, (flow, serves, neck) => m.tallLeg(flow, serves, neck, need));
    const taller = tall ? branchOn(m, ordered, tall, clearFromMm, reachOf) : null;
    if (taller && Number.isFinite(taller.cost) && (!best || taller.cost < best.cost)) best = taller;
  }
  return best ? { cost: best.cost, hooks: best.hooks, endsOnTerminal: best.endsOnTerminal } : null;
}

/** A side's branches at every station: for each, every stretch of neighbours it can serve. */
interface SideBranches {
  order: number[];
  /** flowUpTo[k]: the flow of the first k. */
  flowUpTo: number[];
  /** [station index][from]: the branches starting with that diffuser. */
  at: Branch[][][];
}

/** Null where some diffuser of the side can hang at no station of it. */
function sideBranches(
  m: LayoutModel, line: MainLine, stations: readonly number[], side: 1 | -1, mainHalfMm: number, barred: ReadonlySet<string>,
): SideBranches | null {
  const centre = (index: number) => {
    const { element } = m.ctx.terminals[index]!;
    return minus(toLocal(m.ctx.frame, { x: element.position.x + element.width / 2, y: element.position.y + element.depth / 2 }), line.origin);
  };
  const where = new Map(line.members.map((index) => [index, centre(index)]));
  const own = line.members.filter((index) => (dot(where.get(index)!, line.across) >= 0 ? 1 : -1) === side);
  const order = [...own].sort((a, b) => dot(where.get(a)!, line.dir) - dot(where.get(b)!, line.dir) || a - b);
  const outward = order.map((index) => Math.abs(dot(where.get(index)!, line.across)));
  const flowUpTo = [0];
  for (const index of order) flowUpTo.push(flowUpTo[flowUpTo.length - 1]! + m.ctx.terminals[index]!.airflowM3h);
  if (!order.length) return { order, flowUpTo, at: stations.map(() => []) };
  const clearFromMm = mainHalfMm + m.stubMm + 100;
  // The nearest the main first: they are the ones a main most often leaves with nowhere, and then it is given up at once.
  const hanging: Hanging[][] = stations.map(() => new Array<Hanging>(order.length));
  for (const k of order.map((_, index) => index).sort((a, b) => outward[a]! - outward[b]! || a - b)) {
    const terminal = m.ctx.terminals[order[k]!]!;
    let anywhere = false;
    for (let p = 0; p < stations.length; p += 1) {
      const hooks = hooksAt(m, line, stations[p]!, side, order[k]!, clearFromMm, mainHalfMm, barred);
      if (hooks.length) anywhere = true;
      hanging[p]![k] = {
        flow: terminal.airflowM3h, neck: terminal.neck, outward: outward[k]!, hooks,
        ways: hooks.map((hook) => ({ out: hook.out, window: hook.windowMm, cost: hook.cost, end: hook.kind === 'end', tail: hook.tailMm })),
      };
    }
    if (!anywhere) return null;
  }
  const u = { x: line.across.x * side, y: line.across.y * side };
  const farthest = Math.max(...outward) + m.ctx.settings.flexMaxLengthMm;
  const at = stations.map((station, p) => {
    const joint = add(line.origin, line.dir, station);
    const reaches = new Map<number, number>();
    const reachOf = (leg: DuctLeg) => {
      const half = m.halfOf(leg);
      let reach = reaches.get(half);
      if (reach !== undefined) return reach;
      const start = mainHalfMm + 50;
      let low = start;
      let high = farthest;
      if (m.blocked(add(joint, u, low), add(joint, u, low + 50), half)) reach = 0;
      else if (!m.blocked(add(joint, u, low), add(joint, u, high), half)) reach = high;
      else {
        while (high - low > 50) {
          const middle = (low + high) / 2;
          if (m.blocked(add(joint, u, start), add(joint, u, middle), half)) high = middle;
          else low = middle;
        }
        reach = low;
      }
      reaches.set(half, reach);
      return reach;
    };
    const here = hanging[p]!;
    return order.map((_, from) => {
      const found: Branch[] = [];
      // (In their order out from the main, each new neighbour put in its place.)
      const ordered: Hanging[] = [];
      const most = m.options.allowDoublingBack ? RELAXED_BRANCH_MOST : Infinity;
      for (let to = from + 1; to <= order.length && to - from <= most && here[to - 1]!.hooks.length; to += 1) {
        const next = here[to - 1]!;
        let place = ordered.length;
        while (place && ordered[place - 1]!.outward > next.outward) place -= 1;
        ordered.splice(place, 0, next);
        const best = bestBranch(m, ordered, clearFromMm, reachOf);
        if (!best) continue;
        found.push({ side, station, from, to, flow: flowUpTo[to]! - flowUpTo[from]!, hooks: best.hooks, endsOnTerminal: best.endsOnTerminal, cost: best.cost });
      }
      return found;
    });
  });
  return { order, flowUpTo, at };
}

// ---- The main ----

/** The cheapest layouts on one main: one for each way it may end (none of a terminal at a `barred` place). */
function bestMains(m: LayoutModel, line: MainLine, barred: ReadonlySet<string>): Found[] {
  const total = line.members.reduce((sum, index) => sum + m.ctx.terminals[index]!.airflowM3h, 0);
  const first = m.leg(total, line.members.length, 0, true);
  if (!first) return [];
  const mainHalfMm = m.halfOf(first);
  const reachMm = Math.max(...line.members.map((index) => dot(minus(m.ctx.terminals[index]!.lip, line.origin), line.dir))) + m.ctx.settings.flexMaxLengthMm;
  if (reachMm < line.firstMm) return [];
  const stations: number[] = [];
  // (On one lattice from the collar: every main's branches may then stand on the same places, worked out once.)
  const originAt = dot(line.origin, line.dir);
  for (let station = Math.ceil((originAt + line.firstMm) / STATION_STEP_MM) * STATION_STEP_MM - originAt; station <= reachMm; station += STATION_STEP_MM) {
    stations.push(station);
  }
  if (!stations.length) return [];
  const left = sideBranches(m, line, stations, 1, mainHalfMm, barred);
  if (!left) return [];
  const right = sideBranches(m, line, stations, -1, mainHalfMm, barred);
  if (!right) return [];
  // Every diffuser must hang from somewhere: said at once, before the sweep.
  for (const side of [left, right]) {
    const can = new Array<boolean>(side.order.length).fill(false);
    for (const here of side.at) for (const starting of here) for (const branch of starting) for (let k = branch.from; k < branch.to; k += 1) can[k] = true;
    if (can.includes(false)) return [];
  }

  const na = left.order.length;
  const nb = right.order.length;
  const stateOf = (i: number, j: number) => i * (nb + 1) + j;
  const remaining = (i: number, j: number) => total - left.flowUpTo[i]! - right.flowUpTo[j]!;
  const legs: Array<DuctLeg | null> = [];
  for (let i = 0; i <= na; i += 1) {
    for (let j = 0; j <= nb; j += 1) legs[stateOf(i, j)] = i === na && j === nb ? null : m.leg(remaining(i, j), na - i + nb - j, 0, true);
  }

  // Up to which station the main is blocked, for each half it runs at.
  const blocks = new Map<number, Uint16Array>();
  const blockedUpTo = (half: number) => {
    let upTo = blocks.get(half);
    if (upTo) return upTo;
    upTo = new Uint16Array(stations.length);
    let blocked = m.blocked(line.origin, add(line.origin, line.dir, stations[0]!), half) ? 1 : 0;
    upTo[0] = blocked;
    for (let p = 1; p < stations.length; p += 1) {
      if (m.blocked(add(line.origin, line.dir, stations[p - 1]!), add(line.origin, line.dir, stations[p]!), half)) blocked += 1;
      upTo[p] = blocked;
    }
    blocks.set(half, upTo);
    return upTo;
  };
  const quarter = m.leg(total / 4, 2) ?? first;
  const apart = Math.max(1, Math.ceil(2 * m.model.tapWindowHalfMm(isRoundLeg(quarter) ? 'spin-in' : 'shoe-45', quarter, first) / STATION_STEP_MM));

  const joins = new Map<string, number>();
  const takeOff = (branch: Branch, main: DuctLeg, carried: number) => {
    const serves = branch.to - branch.from;
    const key = `${branch.flow}|${serves}|${main.widthMm}|${main.heightMm}`;
    let price = joins.get(key);
    if (price !== undefined) return price;
    const leg = m.leg(branch.flow, serves);
    price = leg ? m.model.tee(isRoundLeg(leg) ? 'spin-in' : 'shoe-45', leg, branch.flow, main, carried).cost : Infinity;
    joins.set(key, price);
    return price;
  };

  const capTail = (branch: Branch, main: DuctLeg) => {
    const leg = m.leg(branch.flow, branch.to - branch.from);
    return (leg ? m.model.tapWindowHalfMm(isRoundLeg(leg) ? 'spin-in' : 'shoe-45', leg, main) : 0) + m.hangerRoomMm;
  };
  return bestAlongMain<Branch>({
    left: na,
    right: nb,
    stations,
    apart,
    branches: (p, side, from) => (side === 1 ? left : right).at[p]![from] ?? [],
    perMm: (i, j) => {
      const main = legs[stateOf(i, j)];
      return main ? m.perMm(main) : null;
    },
    blockedUpTo: (i, j) => blockedUpTo(m.halfOf(legs[stateOf(i, j)]!)),
    join: (branch, i, j) => {
      const main = legs[stateOf(i, j)]!;
      const after = legs[stateOf(branch.side === 1 ? branch.to : i, branch.side === 1 ? j : branch.to)];
      if (!after) return Infinity;
      const carried = remaining(i, j);
      return takeOff(branch, main, carried) + m.change(main, after, carried - branch.flow);
    },
    capped: (branch, i, j, p) => {
      const main = legs[stateOf(i, j)]!;
      const at = add(line.origin, line.dir, stations[p]!);
      const tail = capTail(branch, main);
      if (m.blocked(at, add(at, line.dir, tail), m.halfOf(main))) return Infinity;
      return takeOff(branch, main, remaining(i, j)) + m.perMm(main) * tail + m.model.capCost(main);
    },
    turned: (branch, i, j) => {
      const leg = m.leg(branch.flow, branch.to - branch.from);
      if (m.turnLeaves(add(line.origin, line.dir, branch.station), line.dir, m.halfOf(legs[stateOf(i, j)]!))) return Infinity;
      return leg ? m.change(legs[stateOf(i, j)]!, leg, remaining(i, j)) + m.model.elbow(leg, 90, branch.flow).cost : Infinity;
    },
    split: (one, other, i, j) => {
      if (m.turnLeaves(add(line.origin, line.dir, one.station), line.dir, m.halfOf(legs[stateOf(i, j)]!))) return Infinity;
      const a = m.leg(one.flow, one.to - one.from);
      const b = m.leg(other.flow, other.to - other.from);
      return a && b ? m.model.elbow(a, 90, one.flow).cost + m.model.elbow(b, 90, other.flow).cost : Infinity;
    },
  }).map((best) => {
    const last = best.branches[best.branches.length - 1]!;
    const main = m.leg(last.flow, last.to - last.from, 0, true) ?? first;
    return { line, branches: best.branches, ending: best.ending, cost: best.cost, capTailMm: Math.ceil(capTail(last, main)) };
  });
}

// ---- Which mains ----

/**
 * Off a packaged unit's connection, where plain straight starts on the main: past the drop's elbow and the transition,
 * as the planner itself makes them (null: no connection, or the planner finds no straight there).
 */
function straightPastConnection(m: LayoutModel, main: DuctLeg): number | null {
  const { ctx } = m;
  if (!ctx.port.lead) return null;
  const far = toWorld(ctx.frame, { x: START_PROBE_MM, y: 0 });
  const probe = buildDuctRunDraftElement({ port: ctx.port, points: [{ ...far, z: ctx.bottomZ }], legSizes: [main], construction: ctx.construction, insulationThicknessMm: m.model.insulationMm },
    'whole-layout-start-probe');
  const spec = readDuctRunSpec(probe);
  if (!spec) return null;
  const plan = planDuctRunSpec(probe.id, spec, { settings: ctx.settings, scene: [...ctx.baseScene, probe] });
  const first = plan.pieces.find((piece) => piece.kind === 'straight' && piece.legIndex === spec.legs.length - 1);
  return first ? Math.ceil(toLocal(ctx.frame, first.start).x) : null;
}

/** The straights a layout needs off the collar: to a take-off, and to a turn (mm). */
function collarRoom(m: LayoutModel, main: DuctLeg): { takeOff: number; turn: number } {
  const { settings, port } = m.ctx;
  const collar = { widthMm: port.widthMm, heightMm: port.heightMm };
  const connector = settings.flexibleConnectorAtUnit ? settings.connectorFabricMm + 2 * settings.connectorMetalMm : 0;
  const straight = Math.max(connector + m.model.collarTransitionLengthMm(collar, main).lengthMm + 50, straightPastConnection(m, main) ?? 0);
  const window = m.model.tapWindowHalfMm(isRoundLeg(main) ? 'spin-in' : 'shoe-45', main, main);
  return { takeOff: Math.ceil(straight + window + 50), turn: Math.ceil(straight + m.model.elbowSetbackMm(main) + settings.elbowNeckMm) };
}

/** The mains to try at this height, each a set of lines (two: across the collar, off a split). */
function mainsToTry(m: LayoutModel, main: DuctLeg): MainLine[][] {
  const { terminals, frame } = m.ctx;
  const members = terminals.map((_, index) => index);
  const centres = terminals.map(({ element }) => toLocal(frame, { x: element.position.x + element.width / 2, y: element.position.y + element.depth / 2 }));
  const room = collarRoom(m, main);
  const half = m.halfOf(main);
  const axis = { x: 1, y: 0 };
  const zero = { x: 0, y: 0 };
  const perMm = m.perMm(main);
  const branchLeg = m.leg(terminals.reduce((sum, terminal) => sum + terminal.airflowM3h, 0) / 4, 2);
  const branchPerMm = branchLeg ? m.perMm(branchLeg) : perMm;
  const total = terminals.reduce((sum, terminal) => sum + terminal.airflowM3h, 0);
  // What a line costs to first order: the air's way out to either side (least at the airflow-weighted median, where
  // the derivative of that sum changes sign), and the step to it.
  const worth = (offset: (index: number) => number, stepMm: number) =>
    terminals.reduce((sum, terminal, index) => sum + (terminal.airflowM3h / total) * Math.abs(offset(index)), 0) * branchPerMm * 4 + stepMm * perMm;

  const mains: MainLine[][] = [];
  if (!m.blocked(zero, { x: room.takeOff, y: 0 }, half)) {
    mains.push([{ origin: zero, dir: axis, across: legNormal(axis), lead: [], upstream: [], firstMm: room.takeOff, members }]);
  }
  const setback = m.model.elbowSetbackMm(main) + m.ctx.settings.elbowNeckMm;
  const leastStep = 2 * setback + 100;
  const low = Math.min(...centres.map((centre) => centre.y));
  const high = Math.max(...centres.map((centre) => centre.y));
  const stepped: Array<{ y: number; worth: number }> = [];
  for (let y = Math.ceil(low / LINE_STEP_MM) * LINE_STEP_MM; y <= high; y += LINE_STEP_MM) {
    if (Math.abs(y) < leastStep) continue;
    const corner = { x: room.turn, y: 0 };
    const origin = { x: room.turn, y };
    if (m.blocked(zero, corner, half) || m.blocked(corner, origin, half) || m.blocked(origin, { x: room.turn + setback + 300, y }, half)) continue;
    // (A diffuser right under it has nowhere to hang.)
    if (centres.some((centre) => centre.x > room.turn && Math.abs(centre.y - y) < half + ROUTE_CLEARANCE_MM)) continue;
    stepped.push({ y, worth: worth((index) => centres[index]!.y - y, Math.abs(y)) });
  }
  stepped.sort((a, b) => a.worth - b.worth || Math.abs(a.y) - Math.abs(b.y));
  const lines: number[] = [];
  for (const { y } of stepped) {
    if (lines.every((other) => Math.abs(other - y) >= LINES_APART_MM)) lines.push(y);
    if (lines.length >= (m.options.allowDoublingBack ? RELAXED_LINES_TRIED : LINES_TRIED)) break;
  }
  for (const y of lines) {
    const corner = { x: room.turn, y: 0 };
    mains.push([{ origin: { x: room.turn, y }, dir: axis, across: legNormal(axis), lead: [zero, corner], upstream: [zero, corner],
      firstMm: Math.ceil(setback + 400), members }]);
  }

  const splits: Array<{ x: number; worth: number }> = [];
  const farX = Math.max(...centres.map((centre) => centre.x));
  for (let x = room.turn + Math.round(main.widthMm / 2); x <= farX; x += LINE_STEP_MM) {
    const at = { x, y: 0 };
    if (m.blocked(zero, at, half) || m.blocked(at, { x, y: 800 }, half) || m.blocked(at, { x, y: -800 }, half)) continue;
    if (centres.some((centre) => Math.abs(centre.x - x) < half + ROUTE_CLEARANCE_MM)) continue;
    splits.push({ x, worth: worth((index) => centres[index]!.x - x, x) });
  }
  splits.sort((a, b) => a.worth - b.worth || a.x - b.x);
  const across: number[] = [];
  for (const { x } of splits) {
    if (across.every((other) => Math.abs(other - x) >= LINES_APART_MM)) across.push(x);
    if (across.length >= (m.options.allowDoublingBack ? RELAXED_SPLITS_TRIED : SPLITS_TRIED)) break;
  }
  for (const x of across) {
    const up = members.filter((index) => centres[index]!.y >= 0);
    const down = members.filter((index) => centres[index]!.y < 0);
    if (!up.length || !down.length) continue;
    const origin = { x, y: 0 };
    const firstMm = Math.ceil(main.widthMm + setback + 200);
    mains.push(([[1, up], [-1, down]] as const).map(([sign, own]) => {
      const dir = { x: 0, y: sign };
      return { origin, dir, across: legNormal(dir), lead: [], upstream: [zero], firstMm, members: own };
    }));
  }
  return mains;
}

/** The trunk heights searched: the deepest the void takes (up to 600), and a step less. */
function heightsToTry(ctx: ServiceCtx, model: SizingModel): number[] {
  const step = model.rectStepMm;
  const tallest = Math.floor(Math.min(600, ctx.maxHeightMm) / step + 1e-9) * step;
  return (model.shape === 'round' ? [tallest] : [tallest, tallest - step]).filter((height) => height >= 150);
}

// ---- As the app's design tree ----

function branchRun(found: Found, branch: Branch, key: string, start: RunDesign['start'], before: Point2D[], offsetMm: number): RunDesign {
  const { line } = found;
  const u = { x: line.across.x * branch.side, y: line.across.y * branch.side };
  const normal = legNormal(u);
  const joint = add(line.origin, line.dir, branch.station);
  const taps: DesignTap[] = branch.hooks.filter((hook) => hook.kind !== 'end').map((hook, index) => {
    const out = { x: line.dir.x * hook.way, y: line.dir.y * hook.way };
    return {
      station: offsetMm + hook.out,
      side: dot(out, normal) > 0 ? 1 as const : -1 as const,
      child: {
        key: `${key}.${index}`, start: { kind: 'tap' as const }, vertices: [add(joint, u, hook.out), hook.end], taps: [],
        end: { kind: 'terminal' as const, terminal: hook.terminal }, airflowM3h: hook.terminal.airflowM3h, allFlex: hook.kind === 'stub',
      },
    };
  });
  const last = branch.hooks[branch.hooks.length - 1]!;
  const far = last.kind === 'end' ? last.end : add(joint, u, last.out + Math.ceil(last.tailMm));
  return {
    key, start, vertices: [...before, joint, far], taps,
    end: last.kind === 'end' ? { kind: 'terminal', terminal: last.terminal } : { kind: 'cap' },
    airflowM3h: 0, allFlex: false,
  };
}

/** One main's run, with its branches. */
function mainRun(found: Found, key: string, start: RunDesign['start']): RunDesign {
  const { line, branches, ending, capTailMm } = found;
  const lead = line.lead.length ? lengthOf([...line.lead, line.origin]) : 0;
  const upTo = [...line.lead, line.origin];
  const lastTwo = ending === 'split' ? branches.slice(-2) : ending === 'turn' ? branches.slice(-1) : [];
  const taken = branches.slice(0, branches.length - lastTwo.length);
  const taps: DesignTap[] = taken.map((branch, index) => ({
    station: lead + branch.station, side: branch.side, child: branchRun(found, branch, `${key}b${index}`, { kind: 'tap' }, [], 0),
  }));
  const final = branches[branches.length - 1]!;
  if (ending === 'turn') {
    const run = branchRun(found, final, key, start, upTo, lead + final.station);
    return { ...run, taps: [...taps, ...run.taps] };
  }
  const at = add(line.origin, line.dir, ending === 'cap' ? final.station + capTailMm : final.station);
  return {
    key, start, vertices: [...upTo, at], taps, airflowM3h: 0, allFlex: false,
    // (A split's outlets: +1 then −1.)
    end: ending === 'cap' ? { kind: 'cap' } : {
      kind: 'split',
      children: [...lastTwo].sort((a, b) => b.side - a.side).map((branch, index) => branchRun(found, branch, `${key}s${index}`, { kind: 'split', side: branch.side }, [], 0)),
    },
  };
}

function designOf(m: LayoutModel, parts: Found[], rank: number): ServiceDesign {
  const key = `wl${rank}`;
  let root: RunDesign;
  let outletMm: number;
  if (parts.length === 1) {
    const { line, branches } = parts[0]!;
    root = mainRun(parts[0]!, key, { kind: 'unit' });
    const first = branches[0]!;
    const leg = m.leg(first.flow, first.to - first.from);
    const main = m.leg(m.ctx.terminals.reduce((sum, terminal) => sum + terminal.airflowM3h, 0), m.ctx.terminals.length, 0, true);
    const window = leg && main ? m.model.tapWindowHalfMm(isRoundLeg(leg) ? 'spin-in' : 'shoe-45', leg, main) : 0;
    outletMm = line.lead.length ? line.origin.x : first.station - window;
  } else {
    const origin = parts[0]!.line.origin;
    outletMm = origin.x;
    const side = (part: Found): 1 | -1 => (part.line.dir.y > 0 ? 1 : -1);
    root = {
      key, start: { kind: 'unit' }, vertices: [{ x: 0, y: 0 }, origin], taps: [], airflowM3h: 0, allFlex: false,
      end: { kind: 'split', children: [...parts].sort((a, b) => side(b) - side(a)).map((part, index) => mainRun(part, `${key}m${index}`, { kind: 'split', side: side(part) })) },
    };
  }
  computeFlows(root);
  const count = parts.reduce((sum, part) => sum + part.branches.length, 0);
  const short = outletMm < m.options.fanOutletMm;
  return {
    label: `Whole layout: ${parts.length > 1 ? 'main across the collar' : 'straight main'}, ${count} branch${count === 1 ? '' : 'es'}`,
    source: 'seed', root, fanOutletMm: Math.round(Math.min(outletMm, m.options.fanOutletMm)), penalty: 0,
    pressurePenaltyPa: short ? m.options.shortOutletPenaltyPa : 0, kind: 'tree', router: m.options.shape, exact: false,
    notes: [{
      code: 'DU_AUTO_LAYOUT', severity: 'info', service: m.ctx.service,
      message: `${m.ctx.terminals.length} terminals on ${count} straight branch${count === 1 ? '' : 'es'}: the whole layout searched at once, among straight branches off one main (not every possible tree).`,
    }],
  };
}

/** A layout by where its runs go, to the lattice: the same at another height is the same to build (sized again anyway). */
function layoutKey(root: RunDesign): string {
  return allRuns(root).map((run) => run.vertices.map(({ x, y }) => `${Math.round(x / STATION_STEP_MM)},${Math.round(y / STATION_STEP_MM)}`).join(' ')).sort().join('|');
}

/** A set of mains solved: its layouts (one for each ending; of two mains, each's best), priced from the collar. */
function solveMains(m: LayoutModel, lines: readonly MainLine[], barred: ReadonlySet<string>): Array<{ parts: Found[]; cost: number }> {
  const total = m.ctx.terminals.reduce((sum, terminal) => sum + terminal.airflowM3h, 0);
  const main = m.leg(total, m.ctx.terminals.length, 0, true);
  if (!main) return [];
  const ways = lines.map((line) => bestMains(m, line, barred));
  if (ways.some((way) => !way.length)) return [];
  if (ways.length === 1) {
    const { lead, origin } = lines[0]!;
    const there = lead.length ? m.perMm(main) * lengthOf([...lead, origin]) + 2 * m.model.elbow(main, 90, total).cost : 0;
    return ways[0]!.map((way) => ({ parts: [way], cost: way.cost + there }));
  }
  const parts = ways.map((way) => way.reduce((best, entry) => (entry.cost < best.cost ? entry : best)));
  const toSplit = lines[0]!.origin.x;
  return [{ parts, cost: parts.reduce((sum, part) => sum + part.cost, 0) + m.perMm(main) * toSplit + 2 * m.model.elbow(main, 90, total).cost }];
}

const NONE_BARRED: ReadonlySet<string> = new Set();

export function searchLayouts(ctx: ServiceCtx, options: LayoutSearchOptions): LayoutSearchResult {
  const result: LayoutSearchResult = { layouts: [], timeLimited: false, worked: null };
  if (ctx.terminals.length < 2) return result;
  const ground = layoutGround(ctx);
  if (ground.kind === 'none') return result;
  const total = ctx.terminals.reduce((sum, terminal) => sum + terminal.airflowM3h, 0);
  const found: Array<{ m: LayoutModel; lines: MainLine[]; parts: Found[]; cost: number }> = [];
  const heights = heightsToTry(ctx, new SizingModel(ctx, options.shape, options.unitAirflowM3h)).slice(0, options.allowDoublingBack ? 1 : undefined);
  if (!heights.length) return result;
  const shared: Shared = (options.reuse?.shared as Shared | undefined) ?? {
    room: ground.kind === 'room' ? ground.outline : null,
    lead: ctx.port.lead?.path.map((point) => toLocal(ctx.frame, point)) ?? [], forced: forcedDoublingBack(ctx),
    branchHalfMm: 0, runouts: new Map(), shapes: new Map(), shapesOf: new Map(), waysByHeight: new Map(),
  };
  result.worked = { shared };
  // A typical branch: three diffusers' air, at the tallest height tried.
  const typical = new LayoutModel(ctx, options, heights[0]!, shared).leg((total / ctx.terminals.length) * Math.min(3, ctx.terminals.length), Math.min(3, ctx.terminals.length));
  if (!typical) return result;
  shared.branchHalfMm = typical.widthMm / 2;
  for (const [level, height] of heights.entries()) {
    // (A step less too: what is built is sized at each height again, but another height can hang another layout.)
    const m = new LayoutModel(ctx, options, height, shared);
    const main = m.leg(total, ctx.terminals.length, 0, true);
    if (!main) continue;
    const mains = mainsToTry(m, main);
    for (const [tried, lines] of mains.entries()) {
      if (Date.now() > options.deadline) {
        result.timeLimited = true;
        return result;
      }
      options.onProgress?.((level + tried / mains.length) / heights.length);
      for (const solved of solveMains(m, lines, NONE_BARRED)) found.push({ m, lines, ...solved });
    }
  }
  found.sort((a, b) => a.cost - b.cost);
  // Different layouts to be built, the cheapest first: at most two endings a main, and none twice.
  const taken = new Map<string, number>();
  const handed = new Set<string>();
  let rank = 0;
  const handOn = (
    m: LayoutModel, lines: MainLine[], parts: Found[], cost: number, barred: ReadonlySet<string>, learnt: ReadonlySet<string>,
  ): SearchedLayout | null => {
    const design = designOf(m, parts, rank);
    const layout = layoutKey(design.root);
    if (handed.has(layout)) return null;
    handed.add(layout);
    rank += 1;
    // (What doubles back weighs in its search cost, not in its cost on the model.)
    const weight = parts.reduce((sum, part) => sum + part.branches.reduce((all, branch) => all + branch.hooks.reduce((one, hook) => one + hook.penalty, 0), 0), 0);
    const searched: ServiceDesign = { ...design, modelCost: cost - weight };
    return {
      design: searched,
      modelCost: cost - weight,
      doublingBack: Math.round(weight / DOUBLE_BACK_WEIGHT),
      searchCost: cost,
      main: lines.length > 1 ? 'across' : 'along',
      again: (terminalIds) => {
        if (Date.now() > options.deadline) return null;
        const at = new Set(terminalIds);
        const more = new Set(barred);
        for (const part of parts) {
          for (const branch of part.branches) {
            for (const hook of branch.hooks) {
              const id = hook.terminal.element.id;
              if (!at.has(id)) continue;
              more.add(hook.kind === 'end' || learnt.has(id) ? wayKey(id, hook.kind, hook.way) : placeKey(id, hook.end));
            }
          }
        }
        if (more.size === barred.size) return null;
        const solved = solveMains(m, lines, more).sort((a, b) => a.cost - b.cost)[0];
        return solved ? handOn(m, lines, solved.parts, solved.cost, more, new Set([...learnt, ...at])) : null;
      },
    };
  };
  for (const entry of found) {
    const line = entry.parts[0]!.line;
    const key = `${entry.parts.length}|${line.origin.x}|${line.origin.y}|${entry.m.heightMm}`;
    if ((taken.get(key) ?? 0) >= 2) continue;
    const layout = handOn(entry.m, entry.lines, entry.parts, entry.cost, NONE_BARRED, NONE_BARRED);
    if (!layout) continue;
    taken.set(key, (taken.get(key) ?? 0) + 1);
    result.layouts.push(layout);
    if (result.layouts.length >= LAYOUTS_KEPT) break;
  }
  return result;
}

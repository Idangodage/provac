/**
 * Zoned designs: mains with zones off them, for a service with more terminals
 * than the tree router takes in one search (steinerArborescence.ts indexes its
 * subsets by bit mask: GROUPED_MAX_TERMINALS) or where its search finds no
 * clean design. As a fitter lays out a large unit's ductwork in a hall: a main
 * from the collar, straight on along its axis (stepping across first to a
 * street between the rows of terminals where its axis runs over them) or split
 * both ways by a bullhead in a street across it, and branches off the main,
 * each serving a zone: the terminals beside one stretch of one side of a main,
 * a few at a time (the router's time grows as three to the power of a zone's
 * terminals: zones of four take well under a second, of eight several).
 *
 * Each zone is designed by the tree router itself, from its take-off: the
 * service's context re-framed there (its terminals, its obstacles, and the
 * main's stretch there as the zone's "unit" behind its collar), so each zone's
 * tree is the router's optimum on its own grid. Each zone starts at the side of
 * the main as planned at its full width (the sizing reduces the main where it
 * finds room). A zone's trees are checked on their own as the stitched design
 * will judge them (its own feasibility loop: what fails is forbidden on its
 * grid and it is routed again); a terminal close to the main is taken straight
 * off it on a stub where its runout fits from in front. Zones are routed one
 * after another, each keeping clear of the mains, of the zones before it and of
 * the starts of the zones after it; a zone the earlier ones leave no tree is
 * routed without them, and those it then meets are routed again round it
 * (rip-up and reroute); a zone with no clean tree from anywhere near its
 * take-off has its terminals planned again as zones of their own. The mains and
 * the zones' trees are stitched into one design tree (designTree.ts), which the
 * optimiser sizes, builds and verifies like any other, with a feasibility loop
 * of its own (learnZonedDesigns): the result is not the optimum over every tree
 * (it is labelled so), but every number on it is the verification's.
 */
import type { Point2D } from '../../../../../types';
import type { DuctAirPort } from '../ductAirPorts';
import {
  branchStubMm,
  cardinal,
  contextInsulationMm,
  dirToLocal,
  dirToWorld,
  flexClear,
  flexOk,
  runoutPath,
  toLocal,
  toWorld,
  type AutoDuctIssue,
  type Frame,
  type ServiceCtx,
  type TerminalCtx,
} from '../ductAutoContext';
import { legNormal } from '../ductBranches';
import { EMPTY_COST } from '../ductEconomics';
import type { ServicePressure } from '../ductPressure';
import { approachBehindLimitMm, approachPassLimitMm, terminalApproach } from '../ductTerminalApproach';
import { isRoundLeg, type DuctLeg, type DuctSide } from '../ductTypes';

import { allRuns, computeFlows, servedTerminals, type DesignEnd, type DesignTap, type RunDesign, type ServiceDesign } from './designTree';
import { checkRuns, frontierGrid, frontierPicks, type ServiceOption, type TreeFailure } from './ductOptimizer';
import { realiseDesign } from './realiseDesign';
import { newRouteCallShare, reuseRouteCall, routeCallKey, storeRouteCall, type RouteCallShare } from './routeCallShare';
import { cutsFromErrors, cutsFromFailures } from './routerCuts';
import { buildRoutingGraph, ROUTE_CLEARANCE_MM } from './routingGraph';
import { sizeDesign } from './sizingDp';
import { SizingModel, type ShapeMode } from './sizingModel';
import { emptyCuts, groupTerminals, routeTrees, type RouterCuts, type SteinerOptions, type SteinerSolution } from './steinerArborescence';

/** Terminals whose stations along a main are closer than this are one row (mm, as groupTerminals has it). */
const ROW_GAP_MM = 900;
/** Rows packed into one zone span at most this along the main (mm). */
const ZONE_SPAN_MM = 4500;
/**
 * A terminal side by side with others along a main, its box nearer the main's side than this, its spigot facing away
 * from the main where it may face it instead: a take-off of its own (mm; zonesOfSide).
 */
const NEAR_SINGLE_MM = 3000;
/** A branch passing a spigot runs about this far in front of it (the router's middle runout reach, mm). */
const LEAF_AHEAD_MM = 800;
/** The main runs on past its last take-off's window before its cap (mm; the realiser keeps 100). */
const MAIN_TAIL_MM = 250;
/**
 * The main's sections are held to the narrowest that carries its flow (the deepest), plus this (mm): the zones start
 * at its side, so a zone is checked on its own exactly where its branch will leave the main.
 */
const MAIN_WIDTH_ALLOWANCE_MM = 0;
/** A zone's first section may be this much wider than the narrowest for its flow (mm): room for its own take-offs. */
const BRANCH_WIDTH_ALLOWANCE_MM = 400;
/** A take-off's branch runs straight past its collar and damper before its first fitting (the realiser's lead, mm). */
const BRANCH_LEAD_MM = 150;
/** Kept on a zone's first straight beyond that (the planner's own fitting lengths round up; mm). */
const ROOT_MARGIN_MM = 50;
/** Groups the grouped router takes (as the service's own search). */
const GROUP_SIZE = 4;
/** A take-off's branch needs this much clear straight off the main before it may turn (its collar, damper, lead and an elbow; mm). */
const ROOT_CLEAR_MM = 900;
/** How far along the main a take-off may move from where its zone wants it, to find a clear start (mm), and the step. */
const STATION_SEARCH_MM = 4000;
const STATION_STEP_MM = 25;
/** Straight a main narrows in between two take-off windows, at the least (the sizing's MIN_REDUCER_ROOM_MM and a margin, mm). */
const REDUCER_ROOM_MM = 600;
/** Beyond a reducer's own length, straight it keeps from the windows either side (the sizing measures them for the branches it picks). */
const REDUCER_MARGIN_MM = 300;
/** The reason a layout gives when the unit's time allowed ran out. */
const TIME_RAN_OUT = 'the time allowed ran out';
/** Where a zone gets no tree from its take-off: the shifts along the main tried, nearest first (mm). */
const STATION_SHIFTS_MM = [600, -600, 1200, -1200, 1800, -1800, 2400, -2400];
/** Plans a zoned design's loop tries, each making more terminals singles, before it gives a layout up. */
const REPLAN_ATTEMPTS = 3;
/** Where a direct stub does not fit at its zone's station: the shifts along the main tried, nearest first (mm). */
const STUB_SHIFTS_MM = [300, -300, 600, -600, 900, -900, 1200, -1200];
/** Prices of fan pressure a zone's router works at (× the life-cycle price), as a service's search. */
const ZONE_PRICE_FACTORS = [1, 0.5, 2];
/** A run of a zone's tree ends at least this far from its own other legs (centre lines, mm): its end is carried on past it. */
const TREE_NEAR_MM = 200;
/** How far the builder may carry a run's end on into its terminal's approach (mm, practice). */
const END_CARRY_MM = 1000;
/** The part of a runout, from its start, still at the ducts' level (the rest drops to the terminal under them). */
const RUNOUT_UPPER_SHARE = 0.6;
/** A zone's loop takes no tree dearer on the router's model than this times its first (practice). */
const ZONE_COST_LIMIT = 2.5;
/**
 * A zone's tree winds round to reach a terminal where its duct there (from the take-off, through the tree, then the
 * runout) runs over this many times the straight from the take-off to the spigot, and ZONE_WIND_EXTRA_MM more: a
 * branch out and along is at most about 1.4 times.
 */
const ZONE_WIND_RATIO = 2;
const ZONE_WIND_EXTRA_MM = 1000;
/** A zone's take-off is tried further along or back for a tree winding past that by this much at least (mm). */
const ZONE_WIND_RETRY_MM = 500;
/** Rounds of a zone's own feasibility loop after its first (its trees verified as a design of their own). */
const ZONE_ROUNDS = 5;
/**
 * Rounds after its first for a zone with no tree tried again (round its neighbours, or with its take-off moved): a
 * zone its full loop left with no tree seldom gets one in later rounds elsewhere either, and a failed loop is its
 * dearest search (17 s a try for four diffusers in a rebuild of the user's open space of 19 November); where another
 * try suits it, its first rounds find it (the same four: a tree in 2.3 s). A zone with a tree that has errors keeps
 * its full loop at each other take-off it tries: there the later rounds are what make it clean.
 */
const ZONE_RETRY_ROUNDS = 1;
/** Rip-ups allowed per zone of a layout (a zone's tree that meets an earlier zone's sends that one round again). */
const MAX_RIP_UPS = 2;
/**
 * A terminal is too close to a main when its centre is within the main's half and this of its centreline: a branch
 * off the main has no room to reach it (its runout drops too steeply from a stub, and going round it doubles back), mm.
 */
const UNDER_MARGIN_MM = 1500;
/** A terminal's centre this close to a main's side (or over it) is under it: no branch off the main can reach it (mm). */
const UNDER_STRICT_MM = 300;
/** A terminal under a main weighs as much as this much longer a run to a street clear of it (mm). */
const UNDER_PENALTY_MM = 3000;
/** Runout positions in front of a spigot the side choice looks at (the router's front reaches, mm). */
const RUNOUT_REACH_MM = [600, 800, 1000];
/** Room a runout position needs past the main's side: a branch's half and the clearance (mm). */
const LEAF_ROOM_MM = 300;
/** How far along its axis a main may run before it steps across to a street (mm). */
const STEP_SEARCH_MM = 6000;
/** How far across its axis a main may step to a street between the rows (mm), and how far along a split may move to one. */
const STREET_SEARCH_MM = 8000;
const STREET_STEP_MM = 100;
/**
 * A row of terminals across a main's end (its last row on one side) with more terminals than this, reaching further
 * from the main than ZONE_SPAN_MM, has the main turn along it: one zone would not serve it (its branch would be a main
 * of its own, too long for the router to design as a zone). As a fitter runs a main round the walls of a room with
 * diffusers along them. (A short row, or one close to the main, stays a zone as before.)
 */
const LONG_ROW_TERMINALS = 4;
/** How far before and past a long row's nearest station a turn's corner is looked for (mm): the leg's street beside it. */
const TURN_SEARCH_BEFORE_MM = 4000;
const TURN_SEARCH_PAST_MM = 1000;
/** A layout whose plan leaves its terminals this many times further from their mains than another's is not routed. */
const HOPELESS_RATIO = 1.5;

export type ZonedLayout = 'axis' | 'split';

export const ZONED_LAYOUT_LABELS: Record<ZonedLayout, string> = {
  axis: 'Zoned main + branches',
  split: 'Zoned split main + branches',
};

/** Each layout as a reason why it found nothing names it ("One main along the collar's axis: ..."). */
const ZONED_REASON_PREFIX: Record<ZonedLayout, string> = {
  axis: "One main along the collar's axis",
  split: 'Two mains split at the collar',
};

/** Terminals by their tags, as a sentence names them: "SAD-3", "SAD-3 and SAD-4", "SAD-3, SAD-4 and 5 more". */
function tagList(labels: readonly string[]): string {
  const named = labels.map((label) => label || 'a terminal');
  if (named.length <= 2) return named.join(' and ');
  if (named.length <= 4) return `${named.slice(0, -1).join(', ')} and ${named[named.length - 1]}`;
  return `${named.slice(0, 2).join(', ')} and ${named.length - 2} more`;
}

export interface ZonedOptions {
  /** The routers the zones are designed with (one design per layout and router). */
  shapes: ReadonlyArray<'rect' | 'round' | 'rectangular'>;
  unitAirflowM3h: number;
  /** Most terminals a zone of several rows gets (the router's exact count). */
  zoneSize: number;
  /** The recommended straight off the fan (mm), and the fan pressure a shorter one costs (Pa). */
  fanOutletMm: number;
  shortOutletPenaltyPa: number;
  /** The fan's pressure budget the sizing works within (Pa; the unit's maximum external static). */
  espBudgetPa: number;
  /** No zone is routed after this time (epoch ms). */
  deadline: number;
  /**
   * The unit's tree-router answers (ductAutoLayout: shared by its designs). A zone's question asked again (the same zone
   * at the same take-off in another plan or round, or in the unit's other design) gets the answer it got before; absent,
   * zonedDesigns keeps one for its own zones; null: every question asked anew (tests).
   */
  routeCalls?: RouteCallShare | null;
  layouts?: readonly ZonedLayout[];
  /** Tests and the debug handle: each zone as it is routed (its terminals, grid nodes, time, whether it got a tree). */
  onZone?: (entry: ZoneEntry) => void;
  /**
   * The progress bar: the share of the zones' work done, 0 to 1 (never less than before; 1 at the end). Each layout
   * to route is weighed by its zones as first planned (zoneWeight), a zone counted as it is laid.
   */
  onProgress?: (done: number) => void;
}

/** One zone as it was routed (ZonedOptions.onZone, inspectZones). */
export interface ZoneEntry {
  layout: ZonedLayout; shape: string; terminals: number; labels: string[]; nodes: number; roots: number; stranded: string[]; ms: number; ok: boolean;
  at: Point2D; solved: string;
  /** The rounds of the zone's own feasibility loop it took (1: its first tree, or none at all). */
  rounds?: number;
}

/**
 * A zone's share of its layout's work, for the progress bar, by its terminals: its first route's median time on the
 * five big rooms of 18 and 19 November, both shapes (195 zones: one terminal 0.1 s, two 0.5, three 0.8, four 2.6,
 * five 4.6), over a pair's.
 */
const ZONE_WEIGHTS = [0, 0.6, 2.8, 4.7, 15, 27];
function zoneWeight(zone: Pick<Zone, 'terminals'>): number {
  const n = zone.terminals.length;
  return n < ZONE_WEIGHTS.length ? ZONE_WEIGHTS[n]! : ZONE_WEIGHTS[ZONE_WEIGHTS.length - 1]! * (n / (ZONE_WEIGHTS.length - 1)) ** 2;
}

/**
 * The share of a zone's weight told once its first tree is routed: the rest as its tries again elsewhere end (half of
 * what is left at each), and all of it once it is laid. Its tries again take a quarter of a zone's time with round
 * branches and half of it rectangular throughout (the same rooms): told only once it was laid, the bar heard nothing
 * for 7 s on the user's room of 19 November (four terminals routed in 2.4 s, then 4.3 s tried a step along the main).
 */
const ZONE_FIRST_SHARE: Record<'rect' | 'round' | 'rectangular', number> = { rect: 0.75, round: 0.75, rectangular: 0.5 };

/** Tests and probes: every zone routed in any run, as it is routed (beside a call's own onZone). */
let zoneInspector: ((entry: ZoneEntry) => void) | null = null;
export function inspectZones(inspector: ((entry: ZoneEntry) => void) | null): void {
  zoneInspector = inspector;
}

export interface ZonedResult {
  designs: ServiceDesign[];
  /** Why a layout gave no design (one line each). */
  reasons: string[];
  /** Where no layout gave a design: the terminals the reasons name (element ids), and why. */
  culprits?: Array<{ terminalId: string; why: 'under-main' | 'stranded' }>;
  /** Router time spent (ms). */
  routerMs: number;
}

type Box = ServiceCtx['obstacles'][number];

/** A main: a straight from `origin` along `dir` (the service's local frame, axis-aligned), the zones off it. */
interface Main {
  /** The run's points before that straight (from the collar: its straight and the step to a street); empty if none. */
  lead: Point2D[];
  origin: Point2D;
  dir: Point2D;
  /** Where its first take-off window may begin (mm along the straight). */
  firstMm: number;
  flowM3h: number;
  /** Half its widest section allowed at full flow, as it is routed (SizingModel.skinMm; mm): the lead's, and the straight's up to its first take-off. */
  offsetMm: number;
  leg: DuctLeg;
  /** Along the straight, the main's half there (filled once the stations are set): it narrows past each take-off. */
  stretches: Array<{ from: number; to: number; halfMm: number }>;
  lengthMm: number;
  /** Kept clear at its end past its last take-off's window (mm): its cap's tail, or the bend where it turns. */
  endRoomMm: number;
  /**
   * A main that turns at its end (its straight then ends at the corner, `lengthMm`): its legs, the mains that carry on
   * from there along a long row of terminals across it, one (an elbow) or both ways (a bullhead).
   */
  legs?: number[];
  /** A leg: the main it carries on from, at that main's end. */
  parent?: number;
}

interface Zone {
  main: number;
  side: DuctSide;
  /** Indices into the service's terminals. */
  terminals: number[];
  flowM3h: number;
  /** The station it wants along its main's straight, and the one it is given (mm). */
  desired: number;
  station: number;
  /** Half its take-off window (estimated, mm), its root section (estimated), and the main's half where it leaves. */
  halfWindowMm: number;
  leg: DuctLeg;
  offsetMm: number;
  /** The widest first section its branch is allowed (its window is made for it). */
  rootLeg: DuctLeg;
  /** A take-off of its own for a terminal of a row by the main (zonesOfSide): the zone it was taken from. */
  near?: number[];
}

interface Plan {
  layout: ZonedLayout;
  mains: Main[];
  /** The split layout's run from the collar to its bullhead (local x). */
  splitAtMm: number | null;
  rootLeg: DuctLeg;
  zones: Zone[];
  /** How its zones were made: the zone size, and the terminals given a take-off of their own. */
  size: ZoneSize;
  singles: ReadonlySet<number>;
  /** Terminals kept in the zones they were made in, where a take-off of their own by the main found no tree. */
  paired: ReadonlySet<number>;
}

/** A rigid change of frame between the service's local frame and a zone's (a turn by a multiple of 90° and a shift). */
interface Reframe { origin: Point2D; n: Point2D; t: Point2D }

const into = (r: Reframe, p: Point2D): Point2D => {
  const dx = p.x - r.origin.x;
  const dy = p.y - r.origin.y;
  return { x: dx * r.n.x + dy * r.n.y, y: dx * r.t.x + dy * r.t.y };
};
const outOf = (r: Reframe, q: Point2D): Point2D => ({ x: r.origin.x + q.x * r.n.x + q.y * r.t.x, y: r.origin.y + q.x * r.n.y + q.y * r.t.y });

function boxInto<T extends { minX: number; maxX: number; minY: number; maxY: number }>(r: Reframe, box: T): T {
  const a = into(r, { x: box.minX, y: box.minY });
  const b = into(r, { x: box.maxX, y: box.maxY });
  return { ...box, minX: Math.min(a.x, b.x), maxX: Math.max(a.x, b.x), minY: Math.min(a.y, b.y), maxY: Math.max(a.y, b.y) };
}

type Line = Pick<Main, 'origin' | 'dir'>;
const along = (main: Line, p: Point2D) => (p.x - main.origin.x) * main.dir.x + (p.y - main.origin.y) * main.dir.y;
const across = (main: Line, p: Point2D) => {
  const w = legNormal(main.dir);
  return (p.x - main.origin.x) * w.x + (p.y - main.origin.y) * w.y;
};
const pointOn = (main: Line, station: number): Point2D => ({ x: main.origin.x + main.dir.x * station, y: main.origin.y + main.dir.y * station });
const polylineMm = (points: readonly Point2D[]) => points.slice(1).reduce((sum, point, index) => sum + Math.hypot(point.x - points[index]!.x, point.y - points[index]!.y), 0);
const leadMm = (main: Main) => polylineMm([...main.lead, main.origin]);

/** The narrowest trunk section that carries a flow (the deepest the catalogue offers), and the widest allowed past it. */
function trunkEstimate(model: SizingModel, flowM3h: number, allowanceMm = MAIN_WIDTH_ALLOWANCE_MM): { narrowest: DuctLeg; widest: DuctLeg } | null {
  const options = model.trunkOptions(flowM3h);
  if (!options.length) return null;
  const narrowest = options.reduce((best, leg) => (leg.widthMm < best.widthMm ? leg : best));
  const allowed = options.filter((leg) => leg.widthMm <= narrowest.widthMm + allowanceMm);
  const widest = allowed.reduce((best, leg) => (leg.widthMm > best.widthMm ? leg : best));
  return { narrowest, widest };
}

/** The main's half at a flow, as it is routed (its widest section allowed, SizingModel.skinMm; mm). */
const HALVES = new WeakMap<SizingModel, Map<number, number>>();
function halfAt(model: SizingModel, flowM3h: number): number {
  let cache = HALVES.get(model);
  if (!cache) HALVES.set(model, (cache = new Map()));
  // (To 10 m³/h: a street search asks for thousands of flows.)
  const key = Math.round(flowM3h / 10);
  let half = cache.get(key);
  if (half === undefined) cache.set(key, (half = (trunkEstimate(model, key * 10)?.widest.widthMm ?? 300) / 2 + model.skinMm + 1));
  return half;
}

/** Where a terminal wants its branch: in front of its spigot as placed (the service's local frame). */
function preferredPoint(terminal: TerminalCtx): Point2D {
  return { x: terminal.lip.x + terminal.normal.x * LEAF_AHEAD_MM, y: terminal.lip.y + terminal.normal.y * LEAF_AHEAD_MM };
}

const centreOf = (terminal: TerminalCtx): Point2D => {
  const { element } = terminal;
  return { x: element.position.x + element.width / 2, y: element.position.y + element.depth / 2 };
};

/**
 * How a main along `line` from station `from` to `to` fits: whether it is blocked (equipment at the duct's level
 * stands in its way, another duct does not: a crossover takes it; or a terminal lies right under it, its centre within
 * the main's half and UNDER_STRICT_MM, where no branch off it reaches: the layout planned there would be given up),
 * and how many terminals it runs over (their centres within its half, at the flow it carries there, and
 * UNDER_MARGIN_MM of its centreline: their runouts have no room).
 */
function lineFit(ctx: ServiceCtx, model: SizingModel, line: Line, from: number, to: number, members: readonly number[], fixedHalfMm?: number): { blocked: boolean; under: number } {
  const centres = members.map((index) => toLocal(ctx.frame, centreOf(ctx.terminals[index]!)));
  const stations = centres.map((centre) => along(line, centre));
  const flowPast = (station: number) => members.reduce((sum, index, j) => sum + (stations[j]! >= station - 1 ? ctx.terminals[index]!.airflowM3h : 0), 0);
  const top = ctx.bottomZ + Math.min(ctx.maxHeightMm, 350) + model.insulationMm;
  const halfOf = (station: number) => fixedHalfMm ?? halfAt(model, flowPast(station));
  const blocked = ctx.obstacles.some((box) => {
    if (box.crossable || box.zMax <= ctx.bottomZ - model.insulationMm || box.zMin >= top) return false;
    const corners = [{ x: box.minX, y: box.minY }, { x: box.maxX, y: box.maxY }];
    const s = corners.map((corner) => along(line, corner));
    const a = corners.map((corner) => across(line, corner));
    if (Math.max(...s) <= from || Math.min(...s) >= to) return false;
    const half = halfOf(Math.max(from, Math.min(...s))) + ROUTE_CLEARANCE_MM;
    return Math.max(...a) > -half && Math.min(...a) < half;
  });
  let under = 0;
  let right = false;
  centres.forEach((centre, k) => {
    const station = stations[k]!;
    const offset = Math.abs(across(line, centre));
    // (Right under it: as planLayout's last check judges the main as placed, from its start, its half carrying what is
    // past a metre back.)
    if (station >= -UNDER_STRICT_MM && station <= to + UNDER_STRICT_MM && offset < halfOf(station - 1000) + UNDER_STRICT_MM) right = true;
    if (station < from - UNDER_MARGIN_MM || station > to + UNDER_MARGIN_MM) return;
    if (offset < halfOf(station) + UNDER_MARGIN_MM) under += 1;
  });
  return { blocked: blocked || right, under };
}

/**
 * A main's half at a station along `line` (the flow of its members at and past it, and `beyondM3h` carried on past its
 * end: a turning main's legs'), as it is routed (mm).
 */
function mainHalfAt(ctx: ServiceCtx, model: SizingModel, line: Line, members: readonly number[], station: number, beyondM3h = 0): number {
  const flow = members.reduce((sum, index) => sum + (along(line, toLocal(ctx.frame, centreOf(ctx.terminals[index]!))) >= station - 1000 ? ctx.terminals[index]!.airflowM3h : 0), beyondM3h);
  return halfAt(model, Math.max(flow, 1));
}

/** The farthest station a main along `line` serves: past its members' furthest preferred point. */
function reachOf(ctx: ServiceCtx, line: Line, members: readonly number[]): number {
  return Math.max(0, ...members.map((index) => along(line, preferredPoint(ctx.terminals[index]!)))) + 1000;
}

/**
 * How many terminals a zone gets: rows (terminals side by side across the main) are packed into zones of at most
 * `pack`; a row longer than that is a zone of its own up to `row` (one branch along it), cut into balanced parts
 * beyond.
 */
interface ZoneSize { pack: number; row: number }

/**
 * The zones of one side of one main: its terminals in rows along it (by the station each wants), rows packed
 * into zones within ZONE_SPAN_MM; a long row a zone of its own, cut into balanced parts past `size.row`, the
 * nearest the main first.
 */
function zonesOfSide(
  ctx: ServiceCtx, main: Main, mainIndex: number, side: DuctSide, members: number[], size: ZoneSize, singles: ReadonlySet<number> = new Set(),
  paired: ReadonlySet<number> = new Set(),
): Zone[] {
  const station = (index: number) => along(main, preferredPoint(ctx.terminals[index]!));
  const sorted = [...members].filter((index) => !singles.has(index)).sort((a, b) => station(a) - station(b));
  const rows: number[][] = [];
  for (const index of sorted) {
    const row = rows[rows.length - 1];
    if (row && station(index) - station(row[row.length - 1]!) <= ROW_GAP_MM) row.push(index);
    else rows.push([index]);
  }
  const groups: number[][] = [];
  let current: number[] = [];
  const flush = () => { if (current.length) groups.push(current); current = []; };
  for (const row of rows) {
    if (row.length > size.pack) {
      flush();
      // Nearest the main first: a part's branch passes the parts nearer the main.
      const out = [...row].sort((a, b) => Math.abs(across(main, ctx.terminals[a]!.lip)) - Math.abs(across(main, ctx.terminals[b]!.lip)));
      const parts = Math.ceil(out.length / size.row);
      for (let part = 0; part < parts; part += 1) {
        groups.push(out.slice(Math.round((part * out.length) / parts), Math.round(((part + 1) * out.length) / parts)));
      }
      continue;
    }
    const first = current.length ? station(current[0]!) : station(row[0]!);
    if (current.length && (current.length + row.length > size.pack || station(row[row.length - 1]!) - first > ZONE_SPAN_MM)) flush();
    current.push(...row);
  }
  flush();
  // A row along the main and near it (each terminal alone across the main, its box within NEAR_SINGLE_MM of the main's
  // side), its spigots facing away from the main where they may face it: a take-off each, its spigot turned to it. A
  // branch they shared has no room to turn along them between the main and the row, and reached one of them by
  // looping round to its far side (the user's front row of 19 November: 14 to 20 m of duct for diffusers 3 to 6 m from
  // the unit). Where a take-off of its own finds no tree (a terminal right by the main, or by the split), the zone
  // they were in (`paired`).
  const alone = new Set(rows.filter((row) => row.length === 1).map((row) => row[0]!));
  const w = legNormal(main.dir);
  const out = { x: w.x * side, y: w.y * side };
  const facing = (normal: Point2D) => normal.x * out.x + normal.y * out.y;
  const byTheMain = (index: number) => {
    const terminal = ctx.terminals[index]!;
    if (paired.has(index) || !alone.has(index) || facing(terminal.normal) < 0.5) return false;
    if (!(terminal.variants ?? []).some((variant) => facing(variant.normal) < -0.5)) return false;
    const centre = toLocal(ctx.frame, centreOf(terminal));
    return Math.abs(across(main, centre)) - Math.max(terminal.element.width, terminal.element.depth) / 2 - main.offsetMm <= NEAR_SINGLE_MM;
  };
  const zoned = groups.flatMap((group): Array<{ terminals: number[]; near?: number[] }> => (group.length > 1 && group.every(byTheMain)
    ? group.map((index) => ({ terminals: [index], near: group })) : [{ terminals: group }]));
  // (Terminals a zone of several could not serve cleanly: each its own take-off.)
  zoned.push(...members.filter((index) => singles.has(index)).map((index) => ({ terminals: [index] })));
  return zoned.map(({ terminals, near }) => {
    const stations = terminals.map(station).sort((a, b) => a - b);
    return {
      ...(near ? { near } : {}),
      main: mainIndex, side, terminals,
      flowM3h: terminals.reduce((sum, index) => sum + ctx.terminals[index]!.airflowM3h, 0),
      desired: stations[Math.floor((stations.length - 1) / 2)]!,
      station: 0, halfWindowMm: 0, leg: { widthMm: 0, heightMm: 0 }, offsetMm: 0, rootLeg: { widthMm: 0, heightMm: 0 },
    };
  });
}

/** The take-off fitting's window half on a main (the larger of a rectangular shoe's and a round spin-in's). */
function windowHalfMm(model: SizingModel, branch: DuctLeg, main: DuctLeg): number {
  const round = Math.min(branch.heightMm, main.heightMm - 50);
  const roundLegOf = { widthMm: round, heightMm: round, diameterMm: round };
  return Math.max(
    model.tapWindowHalfMm(isRoundLeg(branch) ? 'spin-in' : 'shoe-45', branch, main),
    model.tapWindowHalfMm('spin-in', roundLegOf, main),
    model.tapWindowHalfMm('conical', roundLegOf, main),
  );
}

/** The strip a zone's branch leaves the main through (service frame): its section and the clearance, ROOT_CLEAR_MM out. */
function rootStrip(ctx: ServiceCtx, model: SizingModel, main: Main, zone: Pick<Zone, 'side' | 'leg' | 'offsetMm' | 'terminals'>, station: number): Box {
  const w = legNormal(main.dir);
  const out = { x: w.x * zone.side, y: w.y * zone.side };
  const centre = pointOn(main, station);
  const a = { x: centre.x + out.x * zone.offsetMm, y: centre.y + out.y * zone.offsetMm };
  const b = { x: centre.x + out.x * (zone.offsetMm + ROOT_CLEAR_MM), y: centre.y + out.y * (zone.offsetMm + ROOT_CLEAR_MM) };
  // (A branch that carries take-offs is at least as deep as its largest neck and 50, and so as wide: a narrower one
  // cannot take its own branches.)
  const deepest = zone.terminals.length > 1 ? Math.max(...zone.terminals.map((index) => ctx.terminals[index]!.neck)) + 50 : 0;
  const half = Math.max(zone.leg.widthMm, deepest) / 2 + model.skinMm + ROUTE_CLEARANCE_MM;
  const spread = { x: Math.abs(main.dir.x) * half, y: Math.abs(main.dir.y) * half };
  return {
    minX: Math.min(a.x, b.x) - spread.x, maxX: Math.max(a.x, b.x) + spread.x, minY: Math.min(a.y, b.y) - spread.y, maxY: Math.max(a.y, b.y) + spread.y,
    zMin: ctx.bottomZ - model.insulationMm, zMax: ctx.bottomZ + Math.min(ctx.maxHeightMm, 350) + model.insulationMm,
  };
}

const boxesOverlap = (a: Box, b: Box) => a.zMax > b.zMin && a.zMin < b.zMax && a.maxX > b.minX && a.minX < b.maxX && a.maxY > b.minY && a.minY < b.maxY;

/** A box along a straight of the plan (service frame), half `halfMm` either side, in the duct's band. */
function stretchBox(ctx: ServiceCtx, a: Point2D, b: Point2D, halfMm: number, id: string): Box {
  return {
    id, minX: Math.min(a.x, b.x) - halfMm, maxX: Math.max(a.x, b.x) + halfMm, minY: Math.min(a.y, b.y) - halfMm, maxY: Math.max(a.y, b.y) + halfMm,
    zMin: ctx.bottomZ, zMax: ctx.bottomZ + ctx.maxHeightMm,
  };
}

/** A main's ducts as boxes: its lead at full width, and each stretch of its straight at its half there. */
function mainBoxes(ctx: ServiceCtx, main: Main, id: string): Box[] {
  const lead = [...main.lead, main.origin];
  return [
    ...lead.slice(1).map((point, index) => stretchBox(ctx, lead[index]!, point, main.offsetMm - 1, `${id}:lead`)),
    ...main.stretches.map((stretch, index) => alongBox(ctx, main, stretch.from, stretch.to, stretch.halfMm - 1, `${id}:${index}`)),
  ];
}

/** A stretch of a main's straight (stations `from` to `to`, exactly: the next stretch takes over there), half `halfMm` across. */
function alongBox(ctx: ServiceCtx, main: Line, from: number, to: number, halfMm: number, id: string): Box {
  const a = pointOn(main, from);
  const b = pointOn(main, to);
  const spread = { x: Math.abs(main.dir.y) * halfMm, y: Math.abs(main.dir.x) * halfMm };
  return {
    id, minX: Math.min(a.x, b.x) - spread.x, maxX: Math.max(a.x, b.x) + spread.x, minY: Math.min(a.y, b.y) - spread.y, maxY: Math.max(a.y, b.y) + spread.y,
    zMin: ctx.bottomZ, zMax: ctx.bottomZ + ctx.maxHeightMm,
  };
}

/**
 * Zones, and their stations along a main's straight: in order, each window clear of the one before (the realiser
 * spreads them the same way) and where the branch's first straight is clear (a terminal's box beside the main there
 * would leave it no start), the clear station nearest the one the zone wants. The main narrows past each. False where
 * a main that turns has no room for them all before its bend.
 */
function placeZones(ctx: ServiceCtx, model: SizingModel, main: Main, own: Zone[]): boolean {
  const skin = model.skinMm;
  own.sort((a, b) => a.desired - b.desired);
  let reach = main.firstMm;
  let flow = main.flowM3h;
  let previous: Zone | null = null;
  // (A main that turns: every window before its bend, a zone wanting its take-off past the corner given the last
  // station before it.)
  const turned = Boolean(main.legs?.length);
  for (const zone of own) {
    zone.leg = trunkEstimate(model, zone.flowM3h)?.narrowest ?? { widthMm: 300, heightMm: 300 };
    // (Its window for the widest first section its branch is allowed (held to it): a wider one would push the
    // take-offs apart along the main as the realiser spreads overlapping windows, and every branch with them.)
    zone.rootLeg = trunkEstimate(model, zone.flowM3h, BRANCH_WIDTH_ALLOWANCE_MM)?.widest ?? zone.leg;
    zone.halfWindowMm = windowHalfMm(model, zone.rootLeg, main.leg) + 1;
    // (Every zone planned against the main at its full width: the sizing reduces it where it finds the room, which
    // only lengthens the branches' first straights; planning it narrower where the sizing then finds no reducer room
    // leaves the main with no section at all.)
    zone.offsetMm = main.offsetMm;
    const lowest = Math.ceil((reach + zone.halfWindowMm) / STATION_STEP_MM) * STATION_STEP_MM;
    const highest = turned ? Math.floor((main.lengthMm - main.endRoomMm - zone.halfWindowMm) / STATION_STEP_MM) * STATION_STEP_MM : lowest + STATION_SEARCH_MM;
    if (highest < lowest) return false;
    const candidates: number[] = [];
    for (let station = lowest; station <= Math.min(highest, lowest + STATION_SEARCH_MM); station += STATION_STEP_MM) candidates.push(station);
    candidates.sort((a, b) => Math.abs(a - zone.desired) - Math.abs(b - zone.desired) || a - b);
    const clear = (station: number) => {
      const strip = rootStrip(ctx, model, main, zone, station);
      return ctx.obstacles.every((box) => !boxesOverlap(box, strip));
    };
    zone.station = candidates.find(clear) ?? Math.min(highest, Math.max(lowest, Math.ceil(zone.desired / STATION_STEP_MM) * STATION_STEP_MM));
    // The main narrows before this take-off only where its reducer fits between the two windows (the sizing's rule);
    // else it carries on at the section before.
    if (previous && zone.offsetMm < previous.offsetMm) {
      const gap = zone.station - zone.halfWindowMm - (previous.station + previous.halfWindowMm);
      const wider = { widthMm: 2 * (previous.offsetMm - skin - 1), heightMm: main.leg.heightMm };
      const narrower = { widthMm: 2 * (zone.offsetMm - skin - 1), heightMm: main.leg.heightMm };
      if (gap < Math.max(REDUCER_ROOM_MM, model.transition(wider, narrower, flow).lengthMm + REDUCER_MARGIN_MM)) zone.offsetMm = previous.offsetMm;
    }
    reach = zone.station + zone.halfWindowMm;
    flow = Math.max(0, flow - zone.flowM3h);
    previous = zone;
  }
  // (A main that turns ends at its corner, its last window clear of the bend; a capped one past its last window.)
  if (!turned) main.lengthMm = Math.ceil((reach + main.endRoomMm) / 50) * 50;
  restretch(main, own, skin);
  return !turned || reach + main.endRoomMm <= main.lengthMm;
}

/**
 * The main's stretches from its zones' stations (in order along it): each carries what is past its take-off's
 * window start (the reducer before it is never in the take-off's footprint and the clearance round it), the full
 * flow up to the first window. A main with no take-offs of its own (it turns before any) is one stretch at full width.
 */
function restretch(main: Main, own: readonly Zone[], skinMm: number): void {
  const ordered = [...own].sort((a, b) => a.station - b.station);
  const starts = ordered.map((zone) => zone.station - Math.max(zone.halfWindowMm, zone.leg.widthMm / 2 + skinMm + ROUTE_CLEARANCE_MM + 10));
  main.stretches = ordered.length
    ? ordered.map((zone, index) => ({ from: index ? starts[index]! : 0, to: starts[index + 1] ?? main.lengthMm, halfMm: zone.offsetMm }))
    : [{ from: 0, to: main.lengthMm, halfMm: main.offsetMm }];
}

/** A main's turn at its end: its corner (mm along it), the room its bend keeps, and its legs with their terminals. */
interface Turn {
  atMm: number;
  endRoomMm: number;
  legs: Array<{ dir: Point2D; firstMm: number; members: number[] }>;
}

/** How far a terminal's branch runs to a main's straight between two stations (rectilinear, from where it wants its branch, mm). */
function branchReachMm(line: Line, from: number, to: number, point: Point2D): number {
  const station = along(line, point);
  return Math.abs(across(line, point)) + (station < from ? from - station : station > to ? station - to : 0);
}

/**
 * Where a main turns, if it does: the last row of its terminals on a side (by the station each wants along it, rows
 * as zonesOfSide makes them) is a long one across its end (more than LONG_ROW_TERMINALS, reaching further from the
 * main than ZONE_SPAN_MM), and the main turns along it, one way (an elbow) or both (a bullhead, a long row each side).
 * Its corner is at the street beside the row that serves best: the main's length to it and the legs', every
 * terminal's branch to the main or leg it is then beside, and UNDER_PENALTY_MM for each terminal the main runs over or
 * a leg passes nearer than its zones' branches need, nothing at the duct's level in their way. A terminal on a leg's
 * side wanting its branch near the corner or past it goes to the leg. Null where the main runs straight on.
 */
function turnOf(ctx: ServiceCtx, model: SizingModel, main: Main, own: readonly number[]): Turn | null {
  const { settings } = ctx;
  const station = (index: number) => along(main, preferredPoint(ctx.terminals[index]!));
  const centre = (index: number) => toLocal(ctx.frame, centreOf(ctx.terminals[index]!));
  const sideOf = (index: number): DuctSide => (across(main, centre(index)) >= 0 ? 1 : -1);
  const long = ([1, -1] as const).flatMap((side) => {
    const members = own.filter((index) => sideOf(index) === side).sort((a, b) => station(a) - station(b));
    if (!members.length) return [];
    const row = [members[members.length - 1]!];
    for (let k = members.length - 2; k >= 0 && station(row[0]!) - station(members[k]!) <= ROW_GAP_MM; k -= 1) row.unshift(members[k]!);
    const reach = Math.max(...row.map((index) => Math.abs(across(main, centre(index)))));
    return row.length > LONG_ROW_TERMINALS && reach > ZONE_SPAN_MM ? [{ side, row }] : [];
  });
  if (!long.length) return null;
  const w = legNormal(main.dir);
  const flowOf = (members: readonly number[]) => members.reduce((sum, index) => sum + ctx.terminals[index]!.airflowM3h, 0);
  // The bend at the main's end: an elbow's setback, neck and margin on the main's section; a bullhead's own length.
  const endRoomMm = long.length === 1
    ? model.elbowSetbackMm(main.leg) + settings.elbowNeckMm + 25
    : settings.elbowNeckMm + Math.max(main.leg.widthMm, 250) + 150;
  const nearest = Math.min(...long.flatMap((entry) => entry.row.map(station)));
  const lowest = Math.ceil((main.firstMm + endRoomMm) / STREET_STEP_MM) * STREET_STEP_MM;
  let best: { score: number; turn: Turn } | null = null;
  for (let at = Math.max(lowest, Math.floor((nearest - TURN_SEARCH_BEFORE_MM) / STREET_STEP_MM) * STREET_STEP_MM); at <= nearest + TURN_SEARCH_PAST_MM; at += STREET_STEP_MM) {
    const corner = pointOn(main, at);
    const legs = long.map((entry) => {
      const dir = { x: w.x * entry.side, y: w.y * entry.side };
      const members = own.filter((index) => sideOf(index) === entry.side && (entry.row.includes(index) || station(index) >= at - ROW_GAP_MM));
      const flow = flowOf(members);
      const estimate = trunkEstimate(model, flow);
      // (Past an elbow, its bend on the main's section (the leg is planned at that width); past a split, a bullhead
      // tee's outlet: the zones are laid as compactly as the tightest split allows, and the realiser makes the split a
      // smooth Y as wide as the room they leave allows, a bullhead tee only where no smooth Y fits.)
      const firstMm = !estimate ? 0 : long.length === 1 ? endRoomMm
        : halfAt(model, main.flowM3h) + model.splitLeadMm('bullhead', main.leg, estimate.widest, flow / Math.max(main.flowM3h, 1)) + settings.tapCollarMm + 100;
      return { line: { origin: corner, dir }, dir, firstMm, members, estimate, halfMm: long.length === 1 ? main.offsetMm : halfAt(model, flow) };
    });
    if (legs.some((leg) => !leg.estimate || !leg.members.length)) continue;
    const onLegs = new Set(legs.flatMap((leg) => leg.members));
    const straight = own.filter((index) => !onLegs.has(index));
    const fit = lineFit(ctx, model, main, main.firstMm, at, straight);
    if (fit.blocked) continue;
    let score = at + fit.under * UNDER_PENALTY_MM + straight.reduce((sum, index) => sum + branchReachMm(main, main.firstMm, at, preferredPoint(ctx.terminals[index]!)), 0);
    for (const leg of legs) {
      const reach = reachOf(ctx, leg.line, leg.members);
      if (lineFit(ctx, model, leg.line, leg.firstMm, reach, leg.members).blocked) { score = Number.POSITIVE_INFINITY; break; }
      // The row beside a leg kept clear of it by the room each zone's branch needs (it runs ROOT_CLEAR_MM straight off
      // the leg before it may turn, then its runout's leaf room, past the box's half): nearer, it counts as run over.
      const near = leg.members.filter((index) => {
        const { element } = ctx.terminals[index]!;
        return Math.abs(across(leg.line, centre(index))) < leg.halfMm + ROOT_CLEAR_MM + LEAF_ROOM_MM + Math.max(element.width, element.depth) / 2;
      }).length;
      score += reach + near * UNDER_PENALTY_MM
        + leg.members.reduce((sum, index) => sum + branchReachMm(leg.line, leg.firstMm, reach, preferredPoint(ctx.terminals[index]!)), 0);
    }
    if (!Number.isFinite(score) || (best && score >= best.score)) continue;
    best = { score, turn: { atMm: at, endRoomMm, legs: legs.map((leg) => ({ dir: leg.dir, firstMm: leg.firstMm, members: leg.members })) } };
  }
  return best?.turn ?? null;
}

/** The mains of a layout, each in the street that runs over the fewest terminals, and their zones (mains turning where a long row lies across one's end, unless `turns` is off). */
function planLayout(
  ctx: ServiceCtx, model: SizingModel, layout: ZonedLayout, size: ZoneSize, singles: ReadonlySet<number> = new Set(), turns = true,
  paired: ReadonlySet<number> = new Set(),
): Plan | string {
  const { settings } = ctx;
  const total = ctx.terminals.reduce((sum, terminal) => sum + terminal.airflowM3h, 0);
  const root = trunkEstimate(model, total);
  if (!root) return `no duct section carries ${Math.round(total)} m³/h in the ${Math.round(ctx.maxHeightMm)} mm void`;
  const collar: DuctLeg = { widthMm: ctx.port.widthMm, heightMm: ctx.port.heightMm };
  const connector = settings.flexibleConnectorAtUnit ? settings.connectorFabricMm + 2 * settings.connectorMetalMm : 0;
  const transition = model.collarTransitionLengthMm(collar, root.narrowest).lengthMm;
  const fullHalf = root.widest.widthMm / 2 + model.skinMm + 1;
  // An elbow on the full main: its setback, neck and margin (the realiser's bend zone).
  const elbowMm = model.elbowSetbackMm(root.widest) + settings.elbowNeckMm + 25;
  const all = ctx.terminals.map((_, index) => index);
  const mains: Main[] = [];
  let splitAtMm: number | null = null;
  const blank = { stretches: [], lengthMm: 0, endRoomMm: MAIN_TAIL_MM + 100 };
  if (layout === 'axis') {
    const firstMm = connector + transition + 50;
    const axis: Line = { origin: { x: 0, y: 0 }, dir: { x: 1, y: 0 } };
    const ahead = all.filter((index) => toLocal(ctx.frame, centreOf(ctx.terminals[index]!)).x > 0);
    const straight = lineFit(ctx, model, axis, firstMm, reachOf(ctx, axis, ahead), ahead);
    let best = { street: 0, stepAt: 0, score: straight.blocked ? Number.POSITIVE_INFINITY : straight.under * UNDER_PENALTY_MM };
    // In the way on its axis, or over terminals there: a step across to the street that fits best (two elbows, the
    // first past the connector and the transition, where the step itself crosses no row; the step and the run to it a
    // little longer for each terminal it avoids). The run to the step and the step itself keep a reducer's room more
    // than the planned elbows need: the sizing may give the main a wider section there (a constant friction rate's,
    // slower than the velocity limit allows), its elbows and its transition from the collar the longer for it.
    const earliestStep = Math.ceil((connector + transition + elbowMm + REDUCER_ROOM_MM) / 50) * 50;
    if (best.score > 0) {
      for (let stepAt = earliestStep; stepAt <= earliestStep + STEP_SEARCH_MM; stepAt += STREET_STEP_MM * 2) {
        const run = lineFit(ctx, model, axis, 0, stepAt, ahead, fullHalf);
        if (run.blocked) continue;
        for (let street = 2 * elbowMm + REDUCER_ROOM_MM; street <= STREET_SEARCH_MM; street += STREET_STEP_MM) {
          for (const sign of [1, -1]) {
            const line: Line = { origin: { x: stepAt, y: sign * street }, dir: { x: 1, y: 0 } };
            const step: Line = { origin: { x: stepAt, y: 0 }, dir: { x: 0, y: sign } };
            const score = run.under * UNDER_PENALTY_MM + street + (stepAt - earliestStep);
            if (score >= best.score) continue;
            const stepFit = lineFit(ctx, model, step, 0, street, ahead, fullHalf);
            if (stepFit.blocked) continue;
            const fit = lineFit(ctx, model, line, elbowMm, reachOf(ctx, line, ahead), ahead);
            if (fit.blocked) continue;
            const total = score + (fit.under + stepFit.under) * UNDER_PENALTY_MM;
            if (total < best.score) best = { street: sign * street, stepAt, score: total };
          }
        }
      }
    }
    const stepAt = best.stepAt;
    mains.push(best.street === 0
      ? { lead: [], origin: { x: 0, y: 0 }, dir: { x: 1, y: 0 }, firstMm, flowM3h: total, offsetMm: fullHalf, leg: root.widest, ...blank }
      : {
        lead: [{ x: 0, y: 0 }, { x: stepAt, y: 0 }], origin: { x: stepAt, y: best.street }, dir: { x: 1, y: 0 }, firstMm: elbowMm,
        flowM3h: total, offsetMm: fullHalf, leg: root.widest, ...blank,
      });
  } else {
    // The bullhead past the connector and the collar transition, with its own room (the realiser's end clear), moved
    // on along the axis to the street across it that fits best: nothing in the way of the run to it or of either
    // main, the fewest terminals under them (each worth UNDER_PENALTY_MM of a longer run to the bullhead).
    // (The bullhead as wide as the run into it may be: the main's widest section, or, off a packaged unit's connection
    // (its section kept to the bullhead, 1765 mm across), the connection's where that is wider: its outlets that much
    // further out. A unit's own collar narrows to the main before it.)
    const wideCollar = Boolean(ctx.port.lead) && collar.widthMm > root.widest.widthMm;
    const box: DuctLeg = wideCollar ? { widthMm: collar.widthMm, heightMm: root.widest.heightMm } : root.widest;
    const earliest = Math.ceil((connector + transition + settings.elbowNeckMm + Math.max(box.widthMm, 250) + 150) / 50) * 50;
    const sides = [1, -1].map((sign) => all.filter((index) => (ctx.terminals[index]!.lip.y >= 0 ? 1 : -1) === sign));
    if (sides.some((members) => !members.length)) return 'every terminal is on one side of the collar\'s axis';
    const flows = sides.map((members) => members.reduce((sum, index) => sum + ctx.terminals[index]!.airflowM3h, 0));
    const estimates = flows.map((flow) => trunkEstimate(model, flow));
    if (estimates.some((estimate) => !estimate)) return `no duct section carries ${Math.round(Math.max(...flows))} m³/h in the ${Math.round(ctx.maxHeightMm)} mm void`;
    // Each main's first take-off past its outlet. Off a collar wider than the main, the split may be built as a smooth
    // Y (at its default r/W), a bullhead tee or a wye: the outlet as far out as the longest of them puts it, and a
    // reducer's margin (a Y's leg off a 1765 mm drop reaches 2.45 m out, where the bullhead's planned outlet left the
    // first take-offs overlapping it, 18 November). Else past a bullhead tee's outlet, as compactly as the tightest
    // split allows: the realiser makes it a smooth Y as wide as the room left allows, a tee only where none fits.
    const leads = estimates.map((estimate, index) => (wideCollar
      ? Math.max(...(['bullhead', 'y', 'wye'] as const).map((style) => {
        const lead = model.splitLeadMm(style, box, estimate!.widest, flows[index]! / Math.max(total, 1));
        return Number.isFinite(lead) ? lead : 0;
      }))
      : model.splitLeadMm('bullhead', root.widest, estimate!.widest, 0.5)));
    const firsts = leads.map((lead) => box.widthMm / 2 + model.skinMm + 1 + lead + settings.tapCollarMm + 100 + (wideCollar ? REDUCER_MARGIN_MM : 0));
    const axis: Line = { origin: { x: 0, y: 0 }, dir: { x: 1, y: 0 } };
    let best = { at: earliest, score: Number.POSITIVE_INFINITY };
    for (let at = earliest; at <= earliest + STREET_SEARCH_MM; at += STREET_STEP_MM) {
      if (at - earliest >= best.score) break;
      // The run to the bullhead, at full width: nothing in its way, and the terminals under it count.
      const run = lineFit(ctx, model, axis, 0, at, all, fullHalf);
      if (run.blocked) continue;
      let score = at - earliest + run.under * UNDER_PENALTY_MM;
      for (const [index, sign] of [1, -1].entries()) {
        const line: Line = { origin: { x: at, y: 0 }, dir: { x: 0, y: sign } };
        const fit = lineFit(ctx, model, line, firsts[index]!, reachOf(ctx, line, sides[index]!), sides[index]!);
        score = fit.blocked ? Number.POSITIVE_INFINITY : score + fit.under * UNDER_PENALTY_MM;
      }
      if (score < best.score) best = { at, score };
    }
    if (!Number.isFinite(best.score)) return 'no street across the collar\'s axis is clear for the two mains';
    splitAtMm = best.at;
    [1, -1].forEach((sign, index) => {
      mains.push({
        lead: [], origin: { x: best.at, y: 0 }, dir: { x: 0, y: sign }, firstMm: firsts[index]!, flowM3h: flows[index]!,
        offsetMm: halfAt(model, flows[index]!), leg: estimates[index]!.widest, ...blank,
      });
    });
  }
  // Every terminal to the main it is beside: the split's to the main on its side of the collar's axis.
  const owners: number[] = ctx.terminals.map((terminal) => (layout === 'axis' ? 0 : terminal.lip.y >= 0 ? 0 : 1));
  // A long row of terminals across a main's end: the main turns along it, its legs taking the terminals beside them.
  if (turns) {
    for (let index = 0, tops = mains.length; index < tops; index += 1) {
      const main = mains[index]!;
      const turn = turnOf(ctx, model, main, all.filter((other) => owners[other] === index));
      if (!turn) continue;
      main.lengthMm = turn.atMm;
      main.endRoomMm = turn.endRoomMm;
      main.legs = [];
      const corner = pointOn(main, turn.atMm);
      for (const leg of turn.legs) {
        const flowM3h = leg.members.reduce((sum, member) => sum + ctx.terminals[member]!.airflowM3h, 0);
        main.legs.push(mains.length);
        for (const member of leg.members) owners[member] = mains.length;
        // Round an elbow, the leg planned at the width of the main arriving there (the sizing narrows it where it finds
        // room for a reducer, as along any main: planned narrower, a corner packed with take-offs and the bend leaves it
        // none). Off a bullhead, at its own: the split's outlets size it.
        const elbow = turn.legs.length === 1;
        mains.push({
          lead: [], origin: corner, dir: leg.dir, firstMm: leg.firstMm, flowM3h,
          offsetMm: elbow ? main.offsetMm : halfAt(model, flowM3h), leg: elbow ? main.leg : trunkEstimate(model, flowM3h)!.widest, ...blank, parent: index,
        });
      }
    }
  }
  // (A main that turns carries its legs' air past every station: its half there is that much wider.)
  const legFlow = (main: Main) => (main.legs ?? []).reduce((sum, leg) => sum + mains[leg]!.flowM3h, 0);
  // Each terminal's side of its main: where its runout has room, the side most of its spigot's runout positions (any
  // side it may turn to) lie clear of the main, the side its spigot faces as placed at a tie.
  const members = mains.map(() => new Map<DuctSide, number[]>([[1, []], [-1, []]]));
  ctx.terminals.forEach((terminal, index) => {
    const main = mains[owners[index]!]!;
    const own = all.filter((other) => owners[other] === owners[index]);
    const clear = new Map<DuctSide, number>([[1, 0], [-1, 0]]);
    for (const spigot of terminal.variants?.length ? terminal.variants : [terminal]) {
      for (const reach of RUNOUT_REACH_MM) {
        const leaf = { x: spigot.lip.x + spigot.normal.x * reach, y: spigot.lip.y + spigot.normal.y * reach };
        const offset = across(main, leaf);
        const half = mainHalfAt(ctx, model, main, own, along(main, leaf), legFlow(main));
        if (Math.abs(offset) >= half + LEAF_ROOM_MM) clear.set(offset >= 0 ? 1 : -1, clear.get(offset >= 0 ? 1 : -1)! + 1);
      }
    }
    const placed: DuctSide = across(main, preferredPoint(terminal)) >= 0 ? 1 : -1;
    const side: DuctSide = clear.get(1)! === clear.get(-1)! ? placed : clear.get(1)! > clear.get(-1)! ? 1 : -1;
    members[owners[index]!]!.get(side)!.push(index);
  });
  const zones: Zone[] = [];
  for (const [index, main] of mains.entries()) {
    const own = [1, -1].flatMap((side) => zonesOfSide(ctx, main, index, side as DuctSide, members[index]!.get(side as DuctSide)!, size, singles, paired));
    // (A main that turns with no room before its bend for the take-offs it keeps: the layout planned with straight mains.)
    if ((own.length || main.legs?.length) && !placeZones(ctx, model, main, own)) return planLayout(ctx, model, layout, size, singles, false, paired);
    zones.push(...own);
  }
  // A terminal right under a main (its centre within the main's half and a little): no branch off the main reaches it,
  // so the layout is given up before its zones are routed.
  const under = ctx.terminals.findIndex((terminal, index) => {
    const main = mains[owners[index]!]!;
    const centre = toLocal(ctx.frame, centreOf(terminal));
    const station = along(main, centre);
    if (station < -UNDER_STRICT_MM || station > main.lengthMm + UNDER_STRICT_MM) return false;
    const own = all.filter((other) => owners[other] === owners[index]);
    return Math.abs(across(main, centre)) < mainHalfAt(ctx, model, main, own, station, legFlow(main)) + UNDER_STRICT_MM;
  });
  if (under >= 0) return `${ctx.terminals[under]!.element.label || 'a terminal'} lies under its main, where no branch off it reaches`;
  return { layout, mains, splitAtMm, rootLeg: root.widest, zones, size, singles, paired };
}

/** The run's legs as boxes (service frame), each half the widest trunk the run's flow may have, as it is routed. */
function runBoxes(ctx: ServiceCtx, model: SizingModel, run: RunDesign, id: string): Box[] {
  const out: Box[] = [];
  const visit = (current: RunDesign) => {
    const terminal = current.end.kind === 'terminal' ? current.end.terminal : null;
    const single = terminal && !current.taps.length ? terminal.neck : null;
    // (The widest section the sizing may give it: the zones after it keep clear of that.)
    const width = single ?? trunkEstimate(model, current.airflowM3h)?.widest.widthMm ?? 300;
    const half = width / 2 + model.skinMm;
    for (let index = 1; index < current.vertices.length; index += 1) {
      out.push(stretchBox(ctx, current.vertices[index - 1]!, current.vertices[index]!, half, id));
    }
    // The flexible runout into the terminal: the box from the run's end to the spigot.
    if (terminal) out.push(stretchBox(ctx, current.vertices[current.vertices.length - 1]!, terminal.lip, terminal.neck / 2 + 25, id));
    for (const tap of current.taps) visit(tap.child);
    if (current.end.kind === 'split') current.end.children.forEach(visit);
  };
  visit(run);
  return out;
}

/**
 * How far a zone's tree (service frame, from its take-off on the main) runs past ZONE_WIND_RATIO times the straight
 * to each terminal it serves, and ZONE_WIND_EXTRA_MM (mm, summed over its terminals; 0: it reaches each one sensibly).
 */
function windingMm(root: RunDesign): number {
  const start = root.vertices[0]!;
  let excess = 0;
  const visit = (run: RunDesign, before: number) => {
    const length = polylineMm(run.vertices);
    for (const tap of run.taps) visit(tap.child, before + tap.station);
    if (run.end.kind === 'split') for (const child of run.end.children) visit(child, before + length);
    if (run.end.kind === 'plenum') for (const spigot of run.end.spigots) visit(spigot.child, before + length);
    if (run.end.kind !== 'terminal') return;
    const end = run.vertices[run.vertices.length - 1]!;
    const lip = run.end.terminal.lip;
    const duct = before + length + Math.hypot(lip.x - end.x, lip.y - end.y);
    excess += Math.max(0, duct - ZONE_WIND_RATIO * Math.hypot(lip.x - start.x, lip.y - start.y) - ZONE_WIND_EXTRA_MM);
  };
  visit(root, 0);
  return excess;
}

/** The terminal as the zone's frame has it (its spigot sides too), and a map back to the service's. */
function reframeTerminal(frame: Frame, terminal: TerminalCtx, back: Map<TerminalCtx, TerminalCtx>): TerminalCtx {
  const move = (source: TerminalCtx): TerminalCtx => {
    const moved: TerminalCtx = { ...source, lip: toLocal(frame, source.port.lip), normal: cardinal(dirToLocal(frame, source.port.normal)) };
    back.set(moved, source);
    return moved;
  };
  const moved = move(terminal);
  if (terminal.variants?.length) moved.variants = terminal.variants.map(move);
  return moved;
}

/**
 * A single terminal's all-flex branch straight off the main: the take-off's collar and damper, then the flexible
 * runout into the spigot. Fed from in front of its inlet (the terminal approach rule: where its duct leaves the
 * main, no further behind the inlet's face than its neck), on the spigot side facing the main best first; at the
 * zone's station, else a little along the main either way within `bounds` (the neighbours' windows). Its runout
 * bends within the limits, runs clear of everything (the plan's other ducts included) and stays on its side of the
 * main. Null where none does.
 */
function directStub(
  ctx: ServiceCtx, shape: 'rect' | 'round' | 'rectangular', main: Main, zone: Zone, others: readonly Box[], options: ZonedOptions, key: string,
  bounds: readonly [number, number],
): { run: RunDesign; station: number } | null {
  const model = new SizingModel({ ...ctx, obstacles: [...ctx.obstacles, ...others] }, shape, options.unitAirflowM3h);
  const terminal = ctx.terminals[zone.terminals[0]!]!;
  const w = legNormal(main.dir);
  const out = { x: w.x * zone.side, y: w.y * zone.side };
  const half = zone.offsetMm - model.skinMm - 1;
  const mainLeg = { widthMm: 2 * half, heightMm: main.leg.heightMm };
  const neck = { widthMm: terminal.neck, heightMm: terminal.neck, diameterMm: terminal.neck };
  const reach = half + branchStubMm(ctx.settings) + Math.max(0, model.collarLengthMm('spin-in', neck) - ctx.settings.tapCollarMm);
  const stations = [zone.station, ...STUB_SHIFTS_MM.map((shift) => zone.station + shift)].filter((station) => station >= bounds[0] && station <= bounds[1]);
  for (const station of stations) {
    const centre = pointOn(main, station);
    const feed = { x: centre.x + out.x * half, y: centre.y + out.y * half };
    // How far in front of each spigot side the feed lies (behind is negative): the sides it may be fed from, the most facing first.
    const ahead = (spigot: TerminalCtx) => (feed.x - spigot.lip.x) * spigot.normal.x + (feed.y - spigot.lip.y) * spigot.normal.y;
    const sides = (terminal.variants?.length ? terminal.variants : [terminal])
      .filter((spigot) => spigot.port.vertical || -ahead(spigot) <= approachBehindLimitMm(spigot.port))
      .sort((a, b) => ahead(b) - ahead(a));
    for (const spigot of sides) {
      if (!model.stubRunoutFits(centre, out, mainLeg, 'spin-in', spigot, ctx.bottomZ)) continue;
      return {
        station,
        run: {
          key, start: { kind: 'tap' }, vertices: [centre, { x: centre.x + out.x * reach, y: centre.y + out.y * reach }], taps: [],
          end: { kind: 'terminal', terminal: spigot }, airflowM3h: terminal.airflowM3h, allFlex: true,
        },
      };
    }
  }
  return null;
}

/** A zone made ready for the router: its context re-framed at its take-off, its model and grid, and how to solve it. */
interface ZoneSolve {
  zoneCtx: ServiceCtx;
  zoneModel: SizingModel;
  graph: ReturnType<typeof buildRoutingGraph>;
  solve: Omit<SteinerOptions, 'cuts'>;
  reframe: Reframe;
  back: Map<TerminalCtx, TerminalCtx>;
  stranded: number;
}

/** The zone's context re-framed at its take-off (the main's stretch there its unit), and the router's grid for it. */
function prepareZone(ctx: ServiceCtx, shape: 'rect' | 'round' | 'rectangular', plan: Plan, zone: Zone, id: number, others: readonly Box[], options: ZonedOptions): ZoneSolve {
  const main = plan.mains[zone.main]!;
  const w = legNormal(main.dir);
  const n = { x: w.x * zone.side, y: w.y * zone.side };
  const at = pointOn(main, zone.station);
  const reframe: Reframe = { origin: { x: at.x + n.x * zone.offsetMm, y: at.y + n.y * zone.offsetMm }, n, t: legNormal(n) };
  const frame: Frame = { origin: toWorld(ctx.frame, reframe.origin), n: dirToWorld(ctx.frame, reframe.n), t: dirToWorld(ctx.frame, reframe.t) };
  const casingId = `${ctx.unitId}:zoned-main-${zone.main}`;
  const back = new Map<TerminalCtx, TerminalCtx>();
  const terminals = zone.terminals.map((terminalIndex) => reframeTerminal(frame, ctx.terminals[terminalIndex]!, back));
  // The main's stretch where the zone leaves as the zone's unit (behind its collar); the rest of the main, the plan's
  // other ducts and the zones routed before as obstacles.
  const stretch = main.stretches.find((entry) => entry.from <= zone.station && entry.to >= zone.station) ?? main.stretches[0]!;
  const casing = alongBox(ctx, main, stretch.from, stretch.to, zone.offsetMm - 1, casingId);
  const obstacles = [...ctx.obstacles, ...others, casing].map((box) => boxInto(reframe, box));
  const leg = zone.leg;
  const lip = toWorld(ctx.frame, reframe.origin);
  const edge = dirToWorld(ctx.frame, reframe.t);
  const port: DuctAirPort = {
    unitId: casingId, portId: `${casingId}:${id}`, kind: ctx.port.kind,
    lip: { x: lip.x, y: lip.y, z: ctx.bottomZ + leg.heightMm / 2 }, normal: frame.n, widthMm: leg.widthMm, heightMm: leg.heightMm, collarDepthMm: 0,
    edgeA: { x: lip.x - edge.x * leg.widthMm / 2, y: lip.y - edge.y * leg.widthMm / 2 }, edgeB: { x: lip.x + edge.x * leg.widthMm / 2, y: lip.y + edge.y * leg.widthMm / 2 },
    source: 'procedural', provenance: ctx.port.provenance,
  };
  const zoneCtx: ServiceCtx = {
    ...ctx, unitId: casingId, frame, port, terminals, airflowM3h: zone.flowM3h, obstacles,
    settings: { ...ctx.settings, flexibleConnectorAtUnit: false }, behindCollar: new Set([casingId]),
    reachBehind: false, tapStations: undefined,
  };
  const zoneModel = new SizingModel(zoneCtx, shape, options.unitAirflowM3h);
  // The root is a take-off's branch: its collar, damper and lead, then (turning first) an elbow's setback.
  // (A 45° shoe's collar on a wide branch is longer than the standard collar: its first elbow stays past the damper.)
  const stub = branchStubMm(ctx.settings) + BRANCH_LEAD_MM + Math.max(0, zoneModel.collarLengthMm('shoe-45', zone.rootLeg) - ctx.settings.tapCollarMm) + ROOT_MARGIN_MM;
  // Its first elbow's room: for its narrowest section; for the widest it may have (its root section) where its
  // terminals stand clear of that longer straight. The sizing may give its first section the wider (a constant friction
  // rate's, the main's take-off), whose elbow then needs the longer straight: the narrowest's left branches' first legs
  // 40-150 mm short (18 November). Terminals close beside the main leave no room for it, and keep the narrowest's.
  const trunks = zoneModel.trunkOptions(zone.flowM3h);
  const elbowRoom = (section: DuctLeg) => zoneModel.elbowSetbackMm(section) + ctx.settings.elbowNeckMm;
  const least = trunks.length ? Math.min(...trunks.map(elbowRoom)) : 0;
  const widest = Math.max(least, elbowRoom(zone.rootLeg));
  // (How far out its nearest terminal's box begins, from the zone's start at the main's side.)
  const nearestMm = Math.min(...terminals.map((terminal) => {
    const { element } = terminal;
    const centre = toLocal(frame, { x: element.position.x + element.width / 2, y: element.position.y + element.depth / 2 });
    return centre.x - Math.max(element.width, element.depth) / 2;
  }));
  const turnOutletMm = stub + (nearestMm >= stub + widest + LEAF_ROOM_MM ? widest : least);
  // (A zone of one terminal: its runout positions where the grid's merge moved them, its straight branch kept.)
  const graph = buildRoutingGraph(zoneCtx, zoneModel, stub, stub, turnOutletMm, terminals.length === 1);
  const groups = terminals.length > ctx.settings.autoExactTerminals ? groupTerminals(terminals, GROUP_SIZE) : undefined;
  return {
    zoneCtx, zoneModel, graph, reframe, back, stranded: graph.leaves.findIndex((leaves) => !leaves.length),
    solve: {
      lambda: zoneModel.pricePerPa, label: ZONED_LAYOUT_LABELS[plan.layout], fanOutletMm: stub, shortOutletPenaltyPa: 0,
      maxTerminals: ctx.settings.autoExactTerminals, rootTurnMinMm: turnOutletMm, deadline: options.deadline, ...(groups ? { groups } : {}),
    },
  };
}

/**
 * The router's trees for a zone: the share's answer where this very question was asked before (the same grid, prices,
 * cuts and everything else the router reads, compared exactly: routeCallShare.ts), else solved, and kept for the next
 * asking where no repair round of it was cut by the deadline. The answer is the same either way (a deep copy whose
 * terminal ends are this zone's own); only the time differs.
 */
function zoneTrees(prepared: ZoneSolve, solve: SteinerOptions, options: ZonedOptions): SteinerSolution | null {
  const share = options.routeCalls;
  if (!share) return routeTrees(prepared.zoneCtx, prepared.zoneModel, prepared.graph, solve);
  const key = routeCallKey(prepared.zoneCtx, prepared.zoneModel, options.unitAirflowM3h, solve, undefined);
  const shared = reuseRouteCall(share, key, prepared.graph, prepared.zoneCtx);
  if (shared !== undefined) return shared;
  const solution = routeTrees(prepared.zoneCtx, prepared.zoneModel, prepared.graph, solve);
  if (solve.deadline === undefined || Date.now() <= solve.deadline) storeRouteCall(share, key, prepared.graph, prepared.zoneCtx, solution);
  return solution;
}

/**
 * The zone's tree, back in the service's frame: its root a take-off from the main's centreline (null: the router has
 * none). The zone's own feasibility loop first, as a service's (routerCuts.ts): the router's trees sized, built and
 * verified as a design of their own from the zone's take-off, what fails forbidden and routed again, until one is
 * clean (else the one with the fewest errors; the stitched design's loop goes on from there).
 */
function solveZone(
  ctx: ServiceCtx, plan: Plan, zone: Zone, id: number, prepared: ZoneSolve, cuts: RouterCuts, options: ZonedOptions,
  maxRounds = ZONE_ROUNDS, stats?: { rounds: number },
): { root: RunDesign; errors: number } | null {
  let best: { design: ServiceDesign; errors: number } | null = null;
  let first: ServiceDesign | null = null;
  for (let round = 0; round <= maxRounds; round += 1) {
    if (round > 0 && Date.now() > options.deadline) break;
    if (stats) stats.rounds = round + 1;
    // The router at three prices of fan pressure, as a service's search (each tree is then sized exactly).
    // (The first round at the life-cycle price alone: most zones are clean there; the others get all three.)
    const solutions = (round ? ZONE_PRICE_FACTORS : [1]).map((factor) => zoneTrees(prepared, { ...prepared.solve, lambda: prepared.solve.lambda * factor, cuts }, options));
    const solution = solutions[0];
    if (!solution?.designs.length) break;
    const seen = new Set<string>();
    solution.designs = solutions.flatMap((entry) => entry?.designs ?? []).filter((candidate) => {
      const signature = JSON.stringify(allRuns(candidate.root).map((run) => run.vertices.map((vertex) => [Math.round(vertex.x), Math.round(vertex.y)])));
      if (seen.has(signature)) return false;
      seen.add(signature);
      return true;
    });
    // What it has forbidden can leave the router only trees far dearer than its first (a branch looping round to
    // reach a terminal from its far side): no better a fix than the errors they avoid, so the loop stops there. (A
    // take-off of its own for a terminal of a row by the main, with nothing buildable yet, goes on: its straight branch
    // may be a little short, and a branch turning in from beside it is the fix; one that winds is tried from a step
    // along the main, and with no tree at all it goes back to the zone it was taken from.)
    if (first && solution.modelCost > ZONE_COST_LIMIT * (first.modelCost ?? solution.modelCost) && (best || !zone.near)) break;
    // A tree whose runs cross one another (a branch looping back across the zone's first run, a run across itself, a
    // runout across a duct of its own tree) is not built: the branch that crosses is forbidden there. The zone's first
    // run is a branch off the main: where it ends at a terminal, the approach rule judges it from where it leaves the
    // main (not from the zone's collar, as a unit's run); trees that feed it from in front are tried first (one fed
    // from behind its inlet is buildable, kept as a warning where nothing better is).
    const crossed = solution.designs.map((candidate) => ({ candidate, crossing: treeCrossing(prepared.zoneCtx, candidate.root) }));
    const fed = crossed.filter((entry) => !entry.crossing).map((entry) => entry.candidate)
      .sort((a, b) => Number(!rootFedFromFront(a.root)) - Number(!rootFedFromFront(b.root)));
    // (Kept in case none can be built: the first fed from in front and uncrossed, never one that is not.)
    first ??= fed[0] ?? null;
    if (!fed.length) {
      const learnt = cutsFromFailures(crossed.map(({ candidate, crossing }) => ({
        design: candidate, stage: 'realise' as const,
        failure: crossing
          ? { runKey: crossing.key, reason: 'unknown' as const, detail: 'crosses its own tree' }
          : { runKey: candidate.root.key, reason: 'end-terminal' as const, detail: 'fed from behind its inlet' },
      })), cuts);
      if (!learnt) break;
      continue;
    }
    // (The two best trees built and verified: the rest cost more on the model, and the next round learns anyway.)
    // (Reaching a terminal by doubling back is not held against a zone's tree, nor learnt from: the stitched design
    // keeps it as a warning where nothing reaches the terminal straight, and from its take-off a zone often must.)
    const checked = checkZoneTrees(prepared, fed.slice(0, round ? 4 : 2), options, zone);
    const serious = checked.options.map((option) => {
      const issues = option.issues.filter((issue) => issue.code !== 'DU_AUTO_DOUBLE_BACK');
      return { ...option, issues, errors: issues.filter((issue) => issue.severity === 'error').length };
    });
    // (As clean, a tree of smooth Ys before one with a tee its check made: a tee only where nothing as clean has none.)
    const tees = (option: ServiceOption) => (option.design ? teeCount(option.design.root) : 0);
    const top = [...serious].sort((a, b) => a.errors - b.errors || tees(a) - tees(b) || a.modelCost - b.modelCost)[0];
    if (top && (!best || top.errors < best.errors)) best = { design: top.design!, errors: top.errors };
    if (best?.errors === 0) break;
    if (!(cutsFromFailures(checked.failures, cuts) + cutsFromErrors(serious, cuts, prepared.zoneCtx))) break;
  }
  // (None could be built at all: no tree for the zone here, so its caller tries the take-off elsewhere.)
  const design = best?.design;
  if (!design) return null;
  const main = plan.mains[zone.main]!;
  // (Each run keeps where the router made it, on the zone's own grid: the zone's feasibility loop learns from it.)
  let counter = 0;
  const convert = (run: RunDesign): RunDesign => ({
    key: `z${zone.main}.${id}.${(counter += 1)}`, start: run.start, vertices: run.vertices.map((vertex) => outOf(prepared.reframe, vertex)),
    taps: run.taps.map((tap) => ({ ...tap, child: convert(tap.child) })),
    end: run.end.kind === 'terminal' ? { kind: 'terminal', terminal: prepared.back.get(run.end.terminal) ?? run.end.terminal }
      : run.end.kind === 'split' ? { kind: 'split', children: run.end.children.map(convert), ...(run.end.tee ? { tee: true as const } : {}) }
        : run.end.kind === 'plenum' ? { ...run.end, spigots: run.end.spigots.map((spigot) => ({ ...spigot, child: convert(spigot.child) })) }
          : run.end,
    airflowM3h: run.airflowM3h, allFlex: run.allFlex,
    ...(run.route ? { route: run.route } : {}),
    ...(run.corridorMm !== undefined ? { corridorMm: run.corridorMm } : {}),
    ...(run.corridors ? { corridors: run.corridors } : {}),
  });
  const root = convert(design.root);
  root.start = { kind: 'tap' };
  root.vertices[0] = pointOn(main, zone.station);
  // (Its first straight now starts at the main's centreline, the zone's offset earlier: every station along it moves on.)
  root.taps = root.taps.map((tap) => ({ ...tap, station: tap.station + zone.offsetMm }));
  if (root.corridors) root.corridors = root.corridors.map((limit) => ({ ...limit, fromMm: limit.fromMm + zone.offsetMm, toMm: limit.toMm + zone.offsetMm }));
  aimRootInlet(ctx, prepared.zoneModel.shape, root, options);
  const errors = best!.errors;
  // Its first section no wider than its window was made for.
  root.corridors = [...(root.corridors ?? []), { fromMm: 0, toMm: zone.offsetMm + 100, halfWidthMm: zone.rootLeg.widthMm / 2 + prepared.zoneModel.skinMm + 1 + ROUTE_CLEARANCE_MM }];
  computeFlows(root);
  return { root, errors };
}

/**
 * The run of a tree (on its zone's grid) that crosses another of its runs, or itself, in plan (null: none does):
 * every leg against every other, strictly (touching at a take-off, a split or a corner is not crossing); a run
 * ending within TREE_NEAR_MM of another leg of its own (the builder carries its end on into the terminal's approach,
 * across it); and each runout as the builder curves it, its upper part (still at the ducts' level) crossing any leg
 * or passing a corner of its own run (the elbow there is as wide as the run). Of two, the one made last.
 */
function treeCrossing(ctx: ServiceCtx, root: RunDesign): RunDesign | null {
  interface Leg { run: RunDesign; depth: number; index: number; a: Point2D; b: Point2D }
  const legs: Leg[] = [];
  const runouts: Array<{ run: RunDesign; depth: number; points: Point2D[] }> = [];
  const visit = (run: RunDesign, depth: number) => {
    for (let index = 1; index < run.vertices.length; index += 1) legs.push({ run, depth, index, a: run.vertices[index - 1]!, b: run.vertices[index]! });
    if (run.end.kind === 'terminal' && run.vertices.length >= 2) {
      const end = run.vertices[run.vertices.length - 1]!;
      const before = run.vertices[run.vertices.length - 2]!;
      const length = Math.hypot(end.x - before.x, end.y - before.y) || 1;
      const path = runoutPath(ctx, end, { x: (end.x - before.x) / length, y: (end.y - before.y) / length }, ctx.bottomZ, run.end.terminal).points;
      runouts.push({ run, depth, points: path });
    }
    for (const tap of run.taps) visit(tap.child, depth + 1);
    if (run.end.kind === 'split') run.end.children.forEach((child) => visit(child, depth + 1));
  };
  visit(root, 0);
  const later = (a: { run: RunDesign; depth: number }, b: { run: RunDesign; depth: number }) => (a.depth >= b.depth ? a.run : b.run);
  for (let i = 0; i < legs.length; i += 1) {
    for (let j = i + 1; j < legs.length; j += 1) {
      const first = legs[i]!;
      const second = legs[j]!;
      if (first.run === second.run && Math.abs(first.index - second.index) <= 1) continue;
      if (segmentsCross(first.a, first.b, second.a, second.b)) return later(first, second);
      if (first.run !== second.run) continue;
      // A run's last leg carried on past its end (the builder extends it into the terminal's approach) into another
      // leg of its own.
      const [other, last] = first.index > second.index ? [second, first] : [first, second];
      if (last.index === first.run.vertices.length - 1) {
        const length = Math.hypot(last.b.x - last.a.x, last.b.y - last.a.y) || 1;
        const on = { x: last.b.x + ((last.b.x - last.a.x) / length) * END_CARRY_MM, y: last.b.y + ((last.b.y - last.a.y) / length) * END_CARRY_MM };
        if (segmentDistance(last.b, on, other.a, other.b) < TREE_NEAR_MM / 2) return first.run;
      }
    }
  }
  // Every run's corners (its elbows are as wide as the run): a runout passes those of its own run nowhere, and those of
  // any other only below them (past its upper part).
  const cornersOf = new Map<RunDesign, Point2D[]>();
  for (const leg of legs) if (!cornersOf.has(leg.run)) cornersOf.set(leg.run, leg.run.vertices.slice(1, -1));
  for (const runout of runouts) {
    const corners = runout.run.vertices.slice(1, -1);
    const upper = Math.max(2, Math.ceil(runout.points.length * RUNOUT_UPPER_SHARE));
    for (let k = 1; k < runout.points.length; k += 1) {
      const a = runout.points[k - 1]!;
      const b = runout.points[k]!;
      if (corners.some((corner) => segmentDistance(corner, corner, a, b) < TREE_NEAR_MM)) return runout.run;
      if (k < upper) {
        for (const [run, others] of cornersOf) {
          if (run !== runout.run && others.some((corner) => segmentDistance(corner, corner, a, b) < TREE_NEAR_MM)) return later(runout, { run, depth: legs.find((leg) => leg.run === run)!.depth });
        }
      }
      for (const leg of legs) {
        // (Its own last leg is where it starts from; another run's duct only where the runout is still up at its level.)
        if (leg.run === runout.run && leg.index === runout.run.vertices.length - 1) continue;
        if (leg.run !== runout.run && k >= upper) continue;
        if (segmentsCross(a, b, leg.a, leg.b)) return later(runout, leg);
      }
    }
  }
  // A run coming back to its own start (its take-off's collar and damper are there): within reach of its first leg.
  for (const leg of legs) {
    if (leg.index < 3) continue;
    const firstLeg = legs.find((other) => other.run === leg.run && other.index === 1);
    if (firstLeg && segmentDistance(leg.a, leg.b, firstLeg.a, firstLeg.b) < TREE_NEAR_MM) return leg.run;
  }
  return null;
}

/** Whether two segments cross strictly inside both (a millimetre in from either end). */
function segmentsCross(p: Point2D, q: Point2D, r: Point2D, t: Point2D): boolean {
  const d = (q.x - p.x) * (t.y - r.y) - (q.y - p.y) * (t.x - r.x);
  if (Math.abs(d) < 1e-9) return false;
  const u = ((r.x - p.x) * (t.y - r.y) - (r.y - p.y) * (t.x - r.x)) / d;
  const v = ((r.x - p.x) * (q.y - p.y) - (r.y - p.y) * (q.x - p.x)) / d;
  const lengthA = Math.hypot(q.x - p.x, q.y - p.y) || 1;
  const lengthB = Math.hypot(t.x - r.x, t.y - r.y) || 1;
  return u > 1 / lengthA && u < 1 - 1 / lengthA && v > 1 / lengthB && v < 1 - 1 / lengthB;
}

/** The least distance between two segments in plan (0 where they cross). */
function segmentDistance(p: Point2D, q: Point2D, r: Point2D, t: Point2D): number {
  const d = (q.x - p.x) * (t.y - r.y) - (q.y - p.y) * (t.x - r.x);
  if (Math.abs(d) > 1e-9) {
    const u = ((r.x - p.x) * (t.y - r.y) - (r.y - p.y) * (t.x - r.x)) / d;
    const v = ((r.x - p.x) * (q.y - p.y) - (r.y - p.y) * (q.x - p.x)) / d;
    if (u > 0 && u < 1 && v > 0 && v < 1) return 0;
  }
  const toSegment = (point: Point2D, a: Point2D, b: Point2D) => {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const length = dx * dx + dy * dy;
    const k = length > 0 ? Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / length)) : 0;
    return Math.hypot(a.x + dx * k - point.x, a.y + dy * k - point.y);
  };
  return Math.min(toSegment(p, r, t), toSegment(q, r, t), toSegment(r, p, q), toSegment(t, p, q));
}

/**
 * Whether a zone's first run (on its own grid, its collar at the origin) feeds the terminal it ends at from in front
 * of its inlet, judged from where it will leave the main: the main's side when sized at its narrowest (the zone's
 * collar stands MAIN_WIDTH_ALLOWANCE_MM / 2 further out at most). A run that ends otherwise passes.
 */
function rootFedFromFront(root: RunDesign): boolean {
  if (root.end.kind !== 'terminal' || root.allFlex) return true;
  const spigot = root.end.terminal;
  if (spigot.port.vertical) return true;
  const feed = { x: -MAIN_WIDTH_ALLOWANCE_MM / 2, y: 0 };
  const approach = terminalApproach({ ...spigot.port, lip: { x: spigot.lip.x, y: spigot.lip.y, z: 0 }, normal: spigot.normal }, feed, root.vertices);
  return !approach || (approach.behindMm <= approachBehindLimitMm(spigot.port) && approach.passMm <= approachPassLimitMm(spigot.port));
}

/**
 * The zone's first run, where it ends at a terminal, judged as the terminal approach rule judges a branch: from where
 * it leaves the main (ductTerminalApproach.ts; on its own grid the router judged it from the zone's collar, or not at
 * all where the run turns right after it). An inlet with that point behind its face is turned to the side that faces
 * it best, among those its runout still reaches from the run's end (bending within the limits, clear of everything).
 */
function aimRootInlet(ctx: ServiceCtx, shape: ShapeMode, root: RunDesign, options: ZonedOptions): void {
  if (root.end.kind !== 'terminal' || root.allFlex || root.vertices.length < 2) return;
  const terminal = root.end.terminal;
  const variants = ctx.terminals.find((entry) => entry.element.id === terminal.element.id)?.variants;
  if (!variants || variants.length < 2) return;
  const feed = root.vertices[0]!;
  const ahead = (spigot: TerminalCtx) => (feed.x - spigot.lip.x) * spigot.normal.x + (feed.y - spigot.lip.y) * spigot.normal.y;
  const fedFromFront = (spigot: TerminalCtx) => spigot.port.vertical || -ahead(spigot) <= approachBehindLimitMm(spigot.port);
  if (fedFromFront(terminal)) return;
  const model = new SizingModel(ctx, shape, options.unitAirflowM3h);
  const end = root.vertices[root.vertices.length - 1]!;
  const before = root.vertices[root.vertices.length - 2]!;
  const length = Math.hypot(end.x - before.x, end.y - before.y) || 1;
  const heading = { x: (end.x - before.x) / length, y: (end.y - before.y) / length };
  const turned = variants.filter(fedFromFront).sort((a, b) => ahead(b) - ahead(a))
    .find((spigot) => flexOk(model.flexRunoutCurve(end, heading, spigot), spigot, ctx.settings) && flexClear(ctx, end, heading, ctx.bottomZ, spigot));
  if (turned) root.end = { kind: 'terminal', terminal: turned };
}

/**
 * A zone's trees checked as a design of their own from its collar: each sized (at its least life-cycle cost within
 * the fan's budget), built and judged as verifyRuns judges (its plans, clashes, doubling back, walls), without the
 * pressures, supports and prices the stitched design gets. What failed, for the zone's loop to learn from.
 */
function checkZoneTrees(prepared: ZoneSolve, designs: readonly ServiceDesign[], options: ZonedOptions, zone: Zone): { options: ServiceOption[]; failures: TreeFailure[] } {
  const { zoneCtx: ctx } = prepared;
  const model = new SizingModel(ctx, prepared.zoneModel.shape, options.unitAirflowM3h);
  const grid = frontierGrid(options.espBudgetPa);
  const failures: TreeFailure[] = [];
  const out: ServiceOption[] = [];
  // Its first run judged as the branch off the main it will be: sized by a branch's rules (start kind) and built with
  // the straight a take-off keeps first (its collar, damper and lead), not a fan collar's.
  const startClearMm = model.collarLengthMm('shoe-45', zone.rootLeg) + ctx.settings.vcdLengthMm + 100;
  const build = (routed: ServiceDesign, learnFrom: boolean): ServiceOption | null => {
    // (Its first section held to its window's width, as the stitched design holds it.)
    const hold = { fromMm: 0, toMm: 100, halfWidthMm: zone.rootLeg.widthMm / 2 + model.skinMm + 1 + ROUTE_CLEARANCE_MM };
    const design: ServiceDesign = {
      // (Clear of fittings only for its take-off's straight, as the stitched design builds it: the router's own
      // straight off the zone's collar may be the whole run, a straight branch into a spigot, whose fitting down to the
      // neck then had nowhere to go.)
      ...routed, fanOutletMm: startClearMm,
      root: { ...routed.root, start: { kind: 'tap' }, corridors: [...(routed.root.corridors ?? []), hold] },
    };
    const frontier = sizeDesign(design, model, grid, (failure) => { if (learnFrom) failures.push({ design: routed, stage: 'sizing', failure }); });
    if (!frontier) return null;
    const pick = frontierPicks(frontier, model.pricePerPa, options.espBudgetPa)[0];
    const point = pick === undefined ? null : frontier.reconstruct(pick);
    if (!point) return null;
    const built = realiseDesign(ctx, model, point, (failure) => { if (learnFrom) failures.push({ design: routed, stage: 'realise', failure }); });
    if (!built) return null;
    const checked = checkRuns(ctx, built.runs, [...design.notes, ...built.notes], built.terminalUpdates);
    // (Only what the zone's loop reads: the tree, which run each built run is, its issues; the rest stays empty.)
    return {
      key: design.label, label: design.label, source: 'steiner', shape: model.shape, runs: built.runs, plans: checked.plans,
      terminalRuns: built.terminalRuns, trunkSections: built.trunkSections, pressure: EMPTY_PRESSURE(ctx.service), espPa: 0, cost: EMPTY_COST,
      errors: checked.errors, warnings: checked.warnings, issues: checked.issues, modelCost: point.modelCost, modelPressurePa: point.modelPressurePa,
      exact: false, design: routed, runKeys: built.runKeys, terminalUpdates: built.terminalUpdates,
    };
  };
  for (const routed of designs) {
    const option = build(routed, true);
    if (option) out.push(option);
    // A tree whose smooth Ys leave it a fault (a Y's bends running into a duct beside it), or that cannot be built with
    // them: a split at a time made a bullhead tee (then all of them), the cleanest kept where it is cleaner. A tee only
    // where no smooth Y goes, as where none fits; its run says so.
    const splits = splitKeys(routed.root);
    if (!splits.length || model.shape === 'round' || (option && seriousErrors(option) === 0)) continue;
    const tries = [...splits.map((key) => new Set([key])), ...(splits.length > 1 ? [new Set(splits)] : [])];
    let best: { option: ServiceOption; tees: number } | null = null;
    for (const tees of tries) {
      const teed = build({ ...routed, root: withTees(routed.root, tees) }, false);
      if (!teed) continue;
      const better = !best || seriousErrors(teed) < seriousErrors(best.option)
        || (seriousErrors(teed) === seriousErrors(best.option) && (tees.size < best.tees || (tees.size === best.tees && teed.modelCost < best.option.modelCost)));
      if (better) best = { option: teed, tees: tees.size };
    }
    if (best && (!option || seriousErrors(best.option) < seriousErrors(option))) out.push(best.option);
  }
  return { options: out, failures };
}

/** What a zone's loop holds against a tree: its errors, reaching a terminal by doubling back aside. */
function seriousErrors(option: ServiceOption): number {
  return option.issues.filter((issue) => issue.severity === 'error' && issue.code !== 'DU_AUTO_DOUBLE_BACK').length;
}

/** The keys of a tree's runs that end in a split. */
function splitKeys(run: RunDesign): string[] {
  const own = run.end.kind === 'split' ? [run.key, ...run.end.children.flatMap(splitKeys)] : [];
  const spigots = run.end.kind === 'plenum' ? run.end.spigots.flatMap((spigot) => splitKeys(spigot.child)) : [];
  return [...own, ...run.taps.flatMap((tap) => splitKeys(tap.child)), ...spigots];
}

/** The tree with the splits of `keys` made bullhead tees (sized and made so: sizingDp's splitStylesFor). */
function withTees(run: RunDesign, keys: ReadonlySet<string>): RunDesign {
  const end: DesignEnd = run.end.kind === 'split'
    ? { kind: 'split', children: run.end.children.map((child) => withTees(child, keys)), ...(keys.has(run.key) || run.end.tee ? { tee: true as const } : {}) }
    : run.end.kind === 'plenum' ? { ...run.end, spigots: run.end.spigots.map((spigot) => ({ ...spigot, child: withTees(spigot.child, keys) })) }
      : run.end;
  return { ...run, taps: run.taps.map((tap) => ({ ...tap, child: withTees(tap.child, keys) })), end };
}

/** How many of a tree's splits its zone made bullhead tees (`tee`). */
function teeCount(run: RunDesign): number {
  const own = run.end.kind === 'split' ? Number(Boolean(run.end.tee)) + run.end.children.reduce((sum, child) => sum + teeCount(child), 0) : 0;
  const spigots = run.end.kind === 'plenum' ? run.end.spigots.reduce((sum, spigot) => sum + teeCount(spigot.child), 0) : 0;
  return own + spigots + run.taps.reduce((sum, tap) => sum + teeCount(tap.child), 0);
}

/** The errors the last zone solved had when verified on its own (-1: none built): the debug report reads it. */
/** A zone check's option has no pressures (checkZoneTrees): an empty one stands in. */
const EMPTY_PRESSURE = (service: ServicePressure['service']): ServicePressure => ({ service, terminals: [], indexTerminalId: null, indexPa: 0, throttlePa: {} });

/** How a zone was designed: its router grid and what its feasibility loop has forbidden (null: a direct stub, and what it kept clear of). */
interface ZoneRecord { prepared: ZoneSolve | null; cuts: RouterCuts; others: readonly Box[] }

/** Where a zone's take-off may be along its main: past the window before it and short of the one after it (mm). */
function stationBounds(plan: Plan, zone: Zone): [number, number] {
  const main = plan.mains[zone.main]!;
  const siblings = plan.zones.filter((other) => other.main === zone.main).sort((a, b) => a.station - b.station);
  const at = siblings.indexOf(zone);
  const before = siblings[at - 1];
  const after = siblings[at + 1];
  return [
    before ? before.station + before.halfWindowMm + zone.halfWindowMm : main.firstMm + zone.halfWindowMm,
    after ? after.station - after.halfWindowMm - zone.halfWindowMm : main.lengthMm - main.endRoomMm - zone.halfWindowMm,
  ];
}

/** The router's tree of one zone, from its take-off on the main, in the service's frame (or why there is none). */
function routeZone(
  ctx: ServiceCtx, shape: 'rect' | 'round' | 'rectangular', plan: Plan, zone: Zone, id: number,
  others: readonly Box[], options: ZonedOptions, viaRouter = false, maxRounds = ZONE_ROUNDS,
): { root: RunDesign; ms: number; record: ZoneRecord; errors: number } | { reason: string; ms: number } {
  // (A direct stub may move the zone's take-off along the main, between its neighbours' windows: the caller sees it.)
  const started = Date.now();
  // A terminal of its own close to the main: straight off it, a take-off's collar and damper and its flexible runout
  // (on the spigot side that takes it best), where that fits; else the router's branch.
  if (zone.terminals.length === 1 && !viaRouter) {
    const stub = directStub(ctx, shape, plan.mains[zone.main]!, zone, others, options, `z${zone.main}.${id}.1`, stationBounds(plan, zone));
    if (stub) {
      zone.station = stub.station;
      return { root: stub.run, ms: Date.now() - started, record: { prepared: null, cuts: emptyCuts(), others }, errors: 0 };
    }
  }
  const prepared = prepareZone(ctx, shape, plan, zone, id, others, options);
  const cuts = emptyCuts();
  const stats = { rounds: 0 };
  const solved = solveZone(ctx, plan, zone, id, prepared, cuts, options, maxRounds, stats);
  const root = solved?.root ?? null;
  const ms = Date.now() - started;
  const { graph, stranded } = prepared;
  if (options.onZone || zoneInspector) {
    const entry: ZoneEntry = {
      layout: plan.layout, shape, terminals: zone.terminals.length, labels: zone.terminals.map((index) => ctx.terminals[index]!.element.label ?? ''),
      nodes: graph.nodeCount, roots: graph.roots.length,
      stranded: graph.leaves.flatMap((leaves, index) => {
        if (leaves.length) return [];
        const source = ctx.terminals[zone.terminals[index]!]!;
        return [`${source.element.label} lip ${Math.round(source.lip.x)},${Math.round(source.lip.y)} n ${source.normal.x},${source.normal.y} v${source.variants?.length ?? 0}`];
      }),
      ms, ok: Boolean(root), at: prepared.reframe.origin, solved: solved ? `tree, ${solved.errors} errors on its own` : 'none', rounds: stats.rounds,
    };
    options.onZone?.(entry);
    zoneInspector?.(entry);
  }
  if (!root) {
    const label = stranded >= 0 ? (ctx.terminals[zone.terminals[stranded]!]!.element.label || 'a terminal') : null;
    const tags = tagList(zone.terminals.map((index) => ctx.terminals[index]!.element.label ?? ''));
    return { reason: label ? `${label} has no runout position a branch off the main can reach` : `no branch from the main reaches ${tags} clear of what is round ${zone.terminals.length === 1 ? 'it' : 'them'}`, ms };
  }
  return { root, ms, record: { prepared, cuts, others }, errors: solved!.errors };
}

/** The run to the bullhead as a box (none on a main straight from the collar): it ends there, exactly, the two mains take over. */
function splitRunBoxes(ctx: ServiceCtx, model: SizingModel, plan: Plan): Box[] {
  return plan.splitAtMm === null ? []
    : [alongBox(ctx, { origin: { x: 0, y: 0 }, dir: { x: 1, y: 0 } }, 0, plan.splitAtMm, plan.rootLeg.widthMm / 2 + model.skinMm, `${ctx.unitId}:zoned-root`)];
}

/** What a zone keeps clear of besides the zones: the run to the bullhead, and every main but its own stretch where it leaves. */
function planBoxesFor(ctx: ServiceCtx, model: SizingModel, plan: Plan, zone: Zone): Box[] {
  const main = plan.mains[zone.main]!;
  const own = main.stretches.findIndex((entry) => entry.from <= zone.station && entry.to >= zone.station);
  return [
    ...splitRunBoxes(ctx, model, plan),
    ...plan.mains.flatMap((other, index) => mainBoxes(ctx, other, `${ctx.unitId}:zoned-main-${index}`)
      .filter((_, k) => index !== zone.main || k !== main.lead.length + own)),
  ];
}

/** The layout's design with every zone routed by one router, stitched into one tree (or why not). */
function stitch(
  ctx: ServiceCtx, shape: 'rect' | 'round' | 'rectangular', plan: Plan, options: ZonedOptions, onWork?: (zone: Zone, share: number) => void,
): { design: ServiceDesign | null; reason: string | null; ms: number; failed?: Zone } {
  const model = new SizingModel(ctx, shape, options.unitAirflowM3h);
  let ms = 0;
  // The progress bar: how much of each zone's weight has been told (ZONE_FIRST_SHARE), each part told once.
  const toldOf = new Map<Zone, number>();
  const tell = (zone: Zone, upTo: number) => {
    const before = toldOf.get(zone) ?? 0;
    if (upTo <= before) return;
    toldOf.set(zone, upTo);
    onWork?.(zone, upTo - before);
  };
  const triedAgain = (zone: Zone) => {
    const before = toldOf.get(zone) ?? 0;
    tell(zone, before + (1 - before) / 2);
  };
  // The plan's own ducts: the run to the bullhead, and each main (its stretch where a zone leaves is that zone's unit).
  const rootBoxes = splitRunBoxes(ctx, model, plan);
  const ductsOf = plan.mains.map((main, index) => mainBoxes(ctx, main, `${ctx.unitId}:zoned-main-${index}`));
  const routed = new Map<Zone, RunDesign>();
  const records = new Map<Zone, ZoneRecord>();
  const boxesOf = new Map<Zone, Box[]>();
  const queue = [...plan.zones].sort((a, b) => a.main - b.main || a.station - b.station);
  let ripUps = 0;
  while (queue.length) {
    if (Date.now() > options.deadline) return { design: null, reason: TIME_RAN_OUT, ms };
    const zone = queue.shift()!;
    const id = plan.zones.indexOf(zone);
    const main = plan.mains[zone.main]!;
    // What the zone keeps clear of: the run to the bullhead, every main but its own stretch where it leaves, and the
    // starts of the zones still to come.
    const fixedFor = () => {
      const own = main.stretches.findIndex((entry) => entry.from <= zone.station && entry.to >= zone.station);
      return [
        ...rootBoxes,
        ...ductsOf.flatMap((boxes, index) => boxes.filter((_, k) => index !== zone.main || k !== main.lead.length + own)),
        ...queue.map((later) => ({ ...rootStrip(ctx, model, plan.mains[later.main]!, later, later.station), id: `${ctx.unitId}:reserve-${plan.zones.indexOf(later)}` })),
      ];
    };
    let fixed = fixedFor();
    const placed = zone.station;
    // (A take-off a direct stub moved: the main's stretches follow it.)
    const followMoved = () => {
      if (zone.station === placed) return;
      restretch(main, plan.zones.filter((other) => other.main === zone.main), model.skinMm);
      ductsOf[zone.main] = mainBoxes(ctx, main, `${ctx.unitId}:zoned-main-${zone.main}`);
    };
    // (The same zone at the same take-off, with the main as wide there, as an earlier plan of this design had: its tree
    // again, re-keyed; the checks of the whole design judge it with its new neighbours.)
    let result = routeZone(ctx, shape, plan, zone, id, [...fixed, ...[...boxesOf.values()].flat()], options);
    ms += result.ms;
    tell(zone, ZONE_FIRST_SHARE[shape]);
    followMoved();
    // Rip up and reroute: where the zones before leave this one no tree, it is routed as if they were not there,
    // and those its tree runs into are routed again after it, round it.
    if ('reason' in result && routed.size && ripUps < MAX_RIP_UPS * plan.zones.length) {
      const alone = routeZone(ctx, shape, plan, zone, id, fixed, options, false, ZONE_RETRY_ROUNDS);
      ms += alone.ms;
      triedAgain(zone);
      followMoved();
      if (!('reason' in alone)) {
        computeFlows(alone.root);
        const mine = runBoxes(ctx, model, alone.root, `${ctx.unitId}:zone-${id}`);
        for (const [other, boxes] of [...boxesOf.entries()]) {
          if (!boxes.some((box) => mine.some((ownBox) => boxesOverlap(box, ownBox)))) continue;
          routed.delete(other);
          boxesOf.delete(other);
          queue.push(other);
          ripUps += 1;
        }
        result = alone;
      }
    }
    // Still none: the take-off a little further along or back, between its neighbours' windows (a terminal close to
    // the main that faces away from it is reached from beside it; a branch finds room for its elbows).
    if ('reason' in result) {
      const original = zone.station;
      const siblings = plan.zones.filter((other) => other.main === zone.main);
      const [lowest, highest] = stationBounds(plan, zone);
      for (const shift of STATION_SHIFTS_MM) {
        const station = original + shift;
        if (station < lowest || station > highest) continue;
        zone.station = station;
        restretch(main, siblings, model.skinMm);
        ductsOf[zone.main] = mainBoxes(ctx, main, `${ctx.unitId}:zoned-main-${zone.main}`);
        fixed = fixedFor();
        const moved = routeZone(ctx, shape, plan, zone, id, [...fixed, ...[...boxesOf.values()].flat()], options, false, ZONE_RETRY_ROUNDS);
        ms += moved.ms;
        triedAgain(zone);
        if (!('reason' in moved)) { result = moved; break; }
      }
      if ('reason' in result) {
        zone.station = original;
        restretch(main, siblings, model.skinMm);
        ductsOf[zone.main] = mainBoxes(ctx, main, `${ctx.unitId}:zoned-main-${zone.main}`);
      }
    }
    if ('reason' in result) return { design: null, reason: result.reason, ms, failed: zone };
    // A tree with errors of its own (checked on its own), or one that winds round to reach a terminal (a branch
    // looping round to a spigot it cannot reach straight from where it leaves the main): the take-off a little further
    // along or back may give a clean one, or one turning in from beside it (a terminal awkward from one place is easy
    // from another); the cleanest kept, then the least winding. (The user's room of 19 November: two groups of
    // diffusers past the main, reached by branches 1.9 and 3.8 m longer than that allows, are reached straight from
    // 0.6 m along or back.)
    const wound = windingMm(result.root);
    if (result.errors > 0 || wound >= ZONE_WIND_RETRY_MM) {
      const original = zone.station;
      const siblings = plan.zones.filter((other) => other.main === zone.main);
      const [lowest, highest] = stationBounds(plan, zone);
      let kept = { result, station: original, wound };
      // (A clean tree that only winds: the take-off a step either way, each a short search, as a zone with none tried
      // again gets: on the user's room the cleaner trees were a step away, and further steps cost more than they gave.)
      const winding = result.errors === 0;
      for (const shift of STATION_SHIFTS_MM.slice(0, winding ? 2 : 4)) {
        const station = original + shift;
        if (station < lowest || station > highest || (kept.result.errors === 0 && kept.wound < ZONE_WIND_RETRY_MM)) continue;
        zone.station = station;
        restretch(main, siblings, model.skinMm);
        ductsOf[zone.main] = mainBoxes(ctx, main, `${ctx.unitId}:zoned-main-${zone.main}`);
        const moved = routeZone(ctx, shape, plan, zone, id, [...fixedFor(), ...[...boxesOf.values()].flat()], options, false, winding ? ZONE_RETRY_ROUNDS : ZONE_ROUNDS);
        ms += moved.ms;
        triedAgain(zone);
        if ('reason' in moved || moved.errors < 0) continue;
        const winds = windingMm(moved.root);
        // (A direct stub may have moved the take-off again: kept where it ended.)
        if (moved.errors < kept.result.errors || (moved.errors === kept.result.errors && winds < kept.wound)) kept = { result: moved, station: zone.station, wound: winds };
      }
      zone.station = kept.station;
      restretch(main, siblings, model.skinMm);
      ductsOf[zone.main] = mainBoxes(ctx, main, `${ctx.unitId}:zoned-main-${zone.main}`);
      result = kept.result;
    }
    computeFlows(result.root);
    routed.set(zone, result.root);
    records.set(zone, result.record);
    boxesOf.set(zone, runBoxes(ctx, model, result.root, `${ctx.unitId}:zone-${id}`));
    tell(zone, 1);
  }
  const design = assemble(ctx, shape, plan, routed, options);
  if (!design) return { design: null, reason: 'a side of the split serves nothing', ms };
  ZONED.set(design, { ctx, shape, plan, options, routed, records });
  return { design, reason: null, ms };
}

/** The mains with their zones' trees as take-offs, ending in caps: one design tree (null: a side of a split serves nothing). */
function assemble(ctx: ServiceCtx, shape: 'rect' | 'round' | 'rectangular', plan: Plan, routed: ReadonlyMap<Zone, RunDesign>, options: ZonedOptions): ServiceDesign | null {
  const model = new SizingModel(ctx, shape, options.unitAirflowM3h);
  // The mains with their zones as take-offs, ending in caps; each section no wider than its zones were placed for. A
  // main that turns carries on round its elbow in the same run (its leg's take-offs at their stations past the corner),
  // or ends in a bullhead, each leg a run of its own.
  const mainRun = (index: number, start: RunDesign['start']): RunDesign => {
    const main = plan.mains[index]!;
    const lead = leadMm(main);
    const vertices = [...main.lead, main.origin, pointOn(main, main.lengthMm)];
    const taps: DesignTap[] = [];
    const corridors: NonNullable<RunDesign['corridors']> = lead > 0 ? [{ fromMm: 0, toMm: lead, halfWidthMm: main.offsetMm + ROUTE_CLEARANCE_MM }] : [];
    const takeOffs = (of: number, fromMm: number) => {
      for (const zone of plan.zones.filter((candidate) => candidate.main === of).sort((a, b) => a.station - b.station)) {
        taps.push({ station: fromMm + zone.station, side: zone.side, child: routed.get(zone)! });
        corridors.push({ fromMm: fromMm + zone.station, toMm: fromMm + zone.station, halfWidthMm: zone.offsetMm + ROUTE_CLEARANCE_MM });
      }
    };
    takeOffs(index, lead);
    const legs = main.legs ?? [];
    let end: DesignEnd = { kind: 'cap' };
    if (legs.length === 1) {
      const leg = plan.mains[legs[0]!]!;
      vertices.push(pointOn(leg, leg.lengthMm));
      takeOffs(legs[0]!, lead + main.lengthMm);
    } else if (legs.length) {
      const sideOf = (legIndex: number): DuctSide => (across(main, { x: main.origin.x + plan.mains[legIndex]!.dir.x, y: main.origin.y + plan.mains[legIndex]!.dir.y }) > 0 ? 1 : -1);
      const ordered = [...legs].sort((a, b) => sideOf(b) - sideOf(a));
      end = { kind: 'split', children: ordered.map((legIndex) => mainRun(legIndex, { kind: 'split', side: sideOf(legIndex) })) };
    }
    return { key: `zm${index}`, start, vertices, taps, end, airflowM3h: 0, allFlex: false, corridors };
  };
  const serves = (run: RunDesign): boolean => run.taps.length > 0 || (run.end.kind === 'split' && run.end.children.every(serves));
  let root: RunDesign;
  if (plan.splitAtMm === null) {
    root = mainRun(0, { kind: 'unit' });
  } else {
    const children = [0, 1].map((index) => mainRun(index, { kind: 'split', side: index === 0 ? 1 : -1 }));
    if (!children.every(serves)) return null;
    root = {
      key: 'zr', start: { kind: 'unit' }, vertices: [{ x: 0, y: 0 }, { x: plan.splitAtMm, y: 0 }], taps: [], end: { kind: 'split', children },
      airflowM3h: 0, allFlex: false, corridors: [{ fromMm: 0, toMm: plan.splitAtMm, halfWidthMm: plan.rootLeg.widthMm / 2 + model.skinMm + 1 + ROUTE_CLEARANCE_MM }],
    };
  }
  computeFlows(root);
  const first = plan.mains[0]!;
  // (The straight off the collar: to the bullhead, the step, the first take-off, or the bend where the main turns first.)
  const firstTakeOffs = plan.zones.filter((zone) => zone.main === 0).map((zone) => zone.station - zone.halfWindowMm);
  const fanOutletMm = Math.round(plan.splitAtMm ?? (first.lead.length ? polylineMm(first.lead)
    : Math.min(...firstTakeOffs, first.legs?.length ? first.lengthMm - first.endRoomMm : Number.POSITIVE_INFINITY)));
  const shortened = fanOutletMm < options.fanOutletMm;
  const zoneCount = plan.zones.length;
  const tops = plan.mains.filter((main) => main.parent === undefined).length;
  const turning = plan.mains.filter((main) => main.legs?.length).length;
  const notes: AutoDuctIssue[] = [{
    code: 'DU_AUTO_ZONED', severity: 'info', service: ctx.service,
    message: `${ctx.terminals.length} terminals in ${zoneCount} zone${zoneCount === 1 ? '' : 's'} off ${tops === 1 ? 'one main' : `${tops} mains split at the collar`}${turning
      ? `, ${turning === 1 && tops > 1 ? 'one of them turning at its end' : tops === 1 ? 'turning at its end' : 'each turning at its end'} along a long row of terminals across it` : ''}, each zone's branch designed by the tree router (not the optimum over every tree).`,
  }];
  return {
    label: `${ZONED_LAYOUT_LABELS[plan.layout]}${turning ? (turning === 1 ? ', turning at the end' : ', turning at the ends') : ''} (${zoneCount} zones, not exact)`, source: 'seed', root, fanOutletMm, penalty: 0,
    pressurePenaltyPa: shortened ? options.shortOutletPenaltyPa : 0, kind: 'tree', notes, router: shape, exact: false,
  };
}

/** How each zoned design was made, for its feasibility loop (learnZonedDesigns). */
interface ZonedState {
  ctx: ServiceCtx;
  shape: 'rect' | 'round' | 'rectangular';
  plan: Plan;
  options: ZonedOptions;
  routed: ReadonlyMap<Zone, RunDesign>;
  records: ReadonlyMap<Zone, ZoneRecord>;
}
const ZONED = new WeakMap<ServiceDesign, ZonedState>();

/** Whether a design is a zoned one (made here). */
export function isZonedDesign(design: ServiceDesign | undefined): boolean {
  return Boolean(design && ZONED.has(design));
}

/**
 * Whether a terminal reached by doubling back (DU_AUTO_DOUBLE_BACK) is so by its zoned design: its zone on a leg of a
 * main that turns along a long row of terminals across its end, the duct turning away on a main (the run to the
 * bullhead, or a main and its legs, keys `zr` and `zm…`). The main then runs along its row back past the unit, as a
 * main round a room's walls does. A zone's own doubling back is never by design, nor a terminal's off a main that runs
 * straight.
 */
export function designedDoublingBack(design: ServiceDesign | undefined, runKey: string | undefined, terminalId: string | undefined): boolean {
  const state = design ? ZONED.get(design) : undefined;
  if (!state || !runKey || !terminalId || !/^z(r|m\d+)$/.test(runKey)) return false;
  const { ctx, plan } = state;
  const index = ctx.terminals.findIndex((terminal) => terminal.element.id === terminalId);
  const zone = plan.zones.find((candidate) => candidate.terminals.includes(index));
  return Boolean(zone && plan.mains[zone.main]!.parent !== undefined);
}

/**
 * The zoned designs' feasibility loop, as the tree router's (routerCuts.ts): each failure the sizing, the realiser
 * or the planner found on a zoned design is traced to the zone it is in, and to the routing decision on that zone's
 * grid that caused it, which is forbidden; those zones are routed again (the others kept) and the design stitched
 * anew. A direct stub that fails is routed instead. Errors on a main are its zones' starts: the take-off nearest is
 * routed from another root. Reaching a terminal behind the collar by doubling back is not learnt from (every layout
 * that reaches it does). Returns the new designs (none where nothing new was learnt).
 */
export function learnZonedDesigns(designs: readonly ServiceDesign[], failures: readonly TreeFailure[], options: readonly ServiceOption[]): ServiceDesign[] {
  const out: ServiceDesign[] = [];
  for (const design of designs) {
    const state = ZONED.get(design);
    if (!state) continue;
    const { ctx, plan } = state;
    const zoneOfKey = (key: string): Zone | null => {
      const match = /^z(\d+)\.(\d+)\./.exec(key);
      return match ? plan.zones[Number(match[2])] ?? null : null;
    };
    // A main's take-off k is its zone (in run order: its own, then its leg's past an elbow); an error on a main, the
    // zone whose take-off is nearest it.
    const mainKey = /^zm(\d+)$/;
    const alongRun = (index: number): Zone[] => {
      const legs = plan.mains[index]!.legs ?? [];
      return [index, ...(legs.length === 1 ? legs : [])]
        .flatMap((of) => plan.zones.filter((zone) => zone.main === of).sort((a, b) => a.station - b.station));
    };
    const zoneOfTap = (key: string, tap: number | undefined): Zone | null => {
      const match = mainKey.exec(key);
      if (!match || tap === undefined) return null;
      return alongRun(Number(match[1]))[tap] ?? null;
    };
    const nearestTakeOff = (key: string, point: Point2D | undefined): Zone | null => {
      const match = mainKey.exec(key);
      if (!match || !point) return null;
      const at = toLocal(ctx.frame, point);
      const away = (zone: Zone) => { const p = pointOn(plan.mains[zone.main]!, zone.station); return Math.hypot(at.x - p.x, at.y - p.y); };
      return alongRun(Number(match[1])).sort((a, b) => away(a) - away(b))[0] ?? null;
    };
    const touched = new Set<Zone>();
    /** The terminals something failed on: the one a run ends at, else every one it serves. */
    const troubled = new Set<number>();
    const indexOf = new Map(ctx.terminals.map((terminal, index) => [terminal.element.id, index]));
    const runsByKey = new Map(allRuns(design.root).map((run) => [run.key, run]));
    const blame = (key: string) => {
      const run = runsByKey.get(key);
      if (!run) return;
      const served = run.end.kind === 'terminal' ? [run.end.terminal] : servedTerminals(run);
      for (const terminal of served) {
        const index = indexOf.get(terminal.element.id);
        if (index !== undefined) troubled.add(index);
      }
    };
    const learn = (zone: Zone | null, apply: (root: RunDesign, record: ZoneRecord) => boolean) => {
      if (!zone) return;
      const record = state.records.get(zone);
      const root = state.routed.get(zone);
      if (!record || !root) return;
      // A direct stub has no grid to learn on: it is routed instead.
      if (!record.prepared) { touched.add(zone); return; }
      // (Re-routed even when its own loop had cut that decision already: under what it has learnt the router gives
      // another tree.)
      apply(root, record);
      touched.add(zone);
    };
    const asSteiner = (root: RunDesign): ServiceDesign => ({ ...design, source: 'steiner', root });
    for (const failure of failures) {
      if (failure.design !== design) continue;
      const key = failure.failure.runKey;
      const inZone = zoneOfKey(key);
      if (inZone) {
        blame(key);
        learn(inZone, (root, record) => cutsFromFailures([{ ...failure, design: asSteiner(root) }], record.cuts) > 0);
        continue;
      }
      // A take-off of a main that does not fit: its zone from another root.
      learn(zoneOfTap(key, failure.failure.tap), (root, record) => cutsFromFailures([{
        design: asSteiner(root), stage: failure.stage, failure: { runKey: root.key, reason: 'unknown', detail: failure.failure.detail },
      }], record.cuts) > 0);
    }
    for (const option of options) {
      if (option.design !== design || !option.errors || !option.runKeys) continue;
      for (const issue of option.issues) {
        // (What a zoned design keeps as warnings where nothing is clean is not chased: doubling back, an inlet approach.)
        if (issue.severity !== 'error' || !issue.runId || issue.code === 'DU_AUTO_DOUBLE_BACK' || issue.code === 'DU_TERMINAL_APPROACH') continue;
        const key = option.runKeys.get(issue.runId) ?? '';
        const inZone = zoneOfKey(key);
        if (inZone) {
          blame(key);
          learn(inZone, (root, record) => cutsFromErrors([{ ...option, source: 'steiner', design: asSteiner(root), issues: [issue], errors: 1 }], record.cuts, ctx) > 0);
          continue;
        }
        learn(nearestTakeOff(key, issue.point), (root, record) => cutsFromFailures([{
          design: asSteiner(root), stage: 'realise', failure: { runKey: root.key, reason: 'origin', detail: issue.message },
        }], record.cuts) > 0);
      }
    }
    if (!touched.size) continue;
    // A zone of several terminals something failed in: the layout planned again with the terminals it failed on each
    // a zone of its own (a take-off each: a direct stub, or a branch to one terminal, where nothing crosses itself),
    // the rest as they were planned.
    const crowded = [...touched].filter((zone) => zone.terminals.length > 1);
    if (crowded.length) {
      const own = new Set(crowded.flatMap((zone) => zone.terminals));
      const blamed = [...troubled].filter((index) => own.has(index));
      const singles = new Set([...plan.singles, ...(blamed.length ? blamed : [...own])]);
      const model = new SizingModel(ctx, state.shape, state.options.unitAirflowM3h);
      // (A zone the new plan leaves without a tree has its terminals made singles too, a few times over.)
      for (let attempt = 0; attempt < REPLAN_ATTEMPTS; attempt += 1) {
        const again = planLayout(ctx, model, plan.layout, plan.size, singles, true, plan.paired);
        if (typeof again === 'string') break;
        const made = stitch(ctx, state.shape, again, state.options);
        if (made.design) { out.push(made.design); break; }
        if (!made.failed || made.failed.terminals.length < 2) break;
        for (const index of made.failed.terminals) singles.add(index);
      }
      continue;
    }
    // Each zone something failed in, routed again from scratch round everything placed now (the plan's ducts and every
    // other zone as it stands: on the grid it was first routed on, the zones routed after it were not there). A zone
    // the router has no tree for there keeps the tree it had: the others still move on.
    const routed = new Map(state.routed);
    const records = new Map(state.records);
    const model = new SizingModel(ctx, state.shape, state.options.unitAirflowM3h);
    let changed = false;
    for (const zone of touched) {
      const id = plan.zones.indexOf(zone);
      const others = [
        ...planBoxesFor(ctx, model, plan, zone),
        ...[...routed.entries()].filter(([other]) => other !== zone)
          .flatMap(([other, root]) => runBoxes(ctx, model, root, `${ctx.unitId}:zone-${plan.zones.indexOf(other)}`)),
      ];
      // On its own grid, with what the stitched design taught it (the cut made above), where it was routed by the
      // router; a direct stub routed by the router now, round everything placed.
      const record = records.get(zone)!;
      if (record.prepared) {
        const solved = solveZone(ctx, plan, zone, id, record.prepared, record.cuts, state.options);
        if (!solved) continue;
        routed.set(zone, solved.root);
        changed = true;
        continue;
      }
      const result = routeZone(ctx, state.shape, plan, zone, id, others, state.options, true);
      if ('reason' in result) continue;
      routed.set(zone, result.root);
      records.set(zone, result.record);
      changed = true;
    }
    if (!changed) continue;
    const next = assemble(ctx, state.shape, plan, routed, state.options);
    if (!next) continue;
    ZONED.set(next, { ...state, routed, records });
    out.push(next);
  }
  return out;
}

/**
 * How far a plan leaves its terminals from their mains, and how long its mains are (mm): every main's length (its lead
 * too, and the run to a bullhead), and each terminal's branch from where it wants it to its main's straight
 * (rectilinear; a terminal behind a main's start or past its end reaches along it too).
 */
function planMeasureMm(ctx: ServiceCtx, plan: Plan): number {
  const mains = plan.mains.reduce((sum, main) => sum + leadMm(main) + main.lengthMm, plan.splitAtMm ?? 0);
  return plan.zones.reduce((sum, zone) => {
    const main = plan.mains[zone.main]!;
    return sum + zone.terminals.reduce((reach, index) => reach + branchReachMm(main, main.firstMm, main.lengthMm, preferredPoint(ctx.terminals[index]!)), 0);
  }, mains);
}

/** Zoned designs of the last few services: a rectangular design asks for each service twice (zonedDesigns). */
const RECENT: Array<{ key: string; result: ZonedResult }> = [];
const RECENT_KEPT = 4;

/** Everything a service's zoned designs depend on: its frame, void, insulation, terminals (airflow, spigots) and obstacles. */
function serviceKey(ctx: ServiceCtx, options: ZonedOptions): string {
  const r = Math.round;
  const spigots = (terminal: TerminalCtx) => (terminal.variants?.length ? terminal.variants : [terminal])
    .map((spigot) => `${r(spigot.lip.x)},${r(spigot.lip.y)},${spigot.normal.x},${spigot.normal.y}`).join('/');
  return [
    ctx.unitId, ctx.service, r(ctx.frame.origin.x), r(ctx.frame.origin.y), ctx.frame.n.x, ctx.frame.n.y, r(ctx.bottomZ), r(ctx.maxHeightMm), ctx.construction, contextInsulationMm(ctx),
    r(ctx.port.widthMm), r(ctx.port.heightMm), options.zoneSize, (options.layouts ?? ['axis', 'split']).join(','),
    ctx.terminals.map((terminal) => `${terminal.element.id}:${r(terminal.airflowM3h)}:${terminal.neck}:${spigots(terminal)}`).join(';'),
    ctx.obstacles.map((box) => `${box.id ?? ''}:${r(box.minX)},${r(box.minY)},${r(box.maxX)},${r(box.maxY)},${r(box.zMin)},${r(box.zMax)}`).join(';'),
  ].join('|');
}

/**
 * The zoned designs of a service: each layout with each router, the zones of `zoneSize` (halved where a zone
 * cannot be designed). Designs only: the optimiser sizes, builds and verifies them.
 *
 * A rectangular design is made twice, the second time with round branches to compare (ductAutoLayout): the same
 * service, terminals and obstacles get the designs already made, whichever router made them (a tree laid out by the
 * rectangular router is sized as well with round branches).
 */
export function zonedDesigns(ctx: ServiceCtx, options: ZonedOptions): ZonedResult {
  const key = serviceKey(ctx, options);
  const recent = RECENT.find((entry) => entry.key === key);
  if (recent) return { ...recent.result, routerMs: 0 };
  // (Each zone question answered once for the unit: its share, else one for these zones.)
  const result = designZones(ctx, { ...options, routeCalls: options.routeCalls === undefined ? newRouteCallShare() : options.routeCalls });
  // (Only a finished search is kept: one the time allowed cut short may do better with more.)
  if (!result.reasons.some((reason) => reason.endsWith(TIME_RAN_OUT))) {
    RECENT.unshift({ key, result });
    RECENT.length = Math.min(RECENT.length, RECENT_KEPT);
  }
  return result;
}

function designZones(ctx: ServiceCtx, options: ZonedOptions): ZonedResult {
  const designs: ServiceDesign[] = [];
  const reasons: string[] = [];
  // The terminals the reasons name: one under its main (planLayout says so by its label), those of a zone no tree laid.
  const culprits = new Map<string, 'under-main' | 'stranded'>();
  const underMain = (said: string) => {
    const terminal = ctx.terminals.find((entry) => entry.element.label && said.startsWith(`${entry.element.label} lies under its main`));
    if (terminal) culprits.set(terminal.element.id, 'under-main');
  };
  let lastStranded: string[] = [];
  let routerMs = 0;
  // Rows whole up to the router's exact count, rows packed in fours; halved where a zone cannot be designed.
  const exact = Math.max(2, options.zoneSize);
  const sizes: ZoneSize[] = [{ pack: Math.min(4, exact), row: exact }, { pack: 2, row: Math.max(2, Math.floor(exact / 2)) }];
  // Each layout measured as planned first: one that leaves its terminals far further from their mains than another
  // does is routed last, and only where the others gave no design (its zones would take long, to lose: terminals
  // behind a main's start reached by doubling back; yet its zones may find what theirs did not).
  const layouts = options.layouts ?? (['axis', 'split'] as const);
  const firstPlans = layouts.map((layout) => planLayout(ctx, new SizingModel(ctx, options.shapes[0] ?? 'rect', options.unitAirflowM3h), layout, sizes[0]!));
  const measured = firstPlans.map((plan) => (typeof plan === 'string' ? Number.POSITIVE_INFINITY : planMeasureMm(ctx, plan)));
  const shortest = Math.min(...measured);
  const hopeless = (index: number) => Number.isFinite(measured[index]!) && measured[index]! > shortest * HOPELESS_RATIO;
  const order = [...layouts.keys()].filter((index) => !hopeless(index)).concat([...layouts.keys()].filter(hopeless));
  // The progress bar: each layout to route weighed by its zones as first planned, for each router; one routed only
  // where the others gave nothing counted once it starts. A zone counts as it is routed, tried again and laid
  // (stitch); a layout planned again (its zones laid anew) or at its next zone size is more work, its zones counted
  // as they come: the bar goes on hearing the run, not waiting until it has passed where it had got to.
  const planWeight = (plan: Plan) => plan.zones.reduce((sum, zone) => sum + zoneWeight(zone), 0);
  const weightOf = (index: number) => {
    const plan = firstPlans[index]!;
    return (typeof plan === 'string' ? 0 : planWeight(plan)) * options.shapes.length;
  };
  let expected = order.filter((index) => !hopeless(index)).reduce((sum, index) => sum + weightOf(index), 0);
  let finished = 0;
  let told = 0;
  const say = (share: number) => {
    if (!options.onProgress || expected <= 0) return;
    const next = Math.min(1, Math.max(told, share));
    if (next < 1 && next - told < 0.005) return;
    told = next;
    options.onProgress(next);
  };
  for (const layoutIndex of order) {
    const layout = layouts[layoutIndex]!;
    if (hopeless(layoutIndex) && designs.length) {
      const said = `${ZONED_REASON_PREFIX[layout]}: ${layout === 'axis' ? 'its main leaves the terminals much further from it' : 'its mains leave the terminals much further from them'} than the other layout does`;
      if (!reasons.includes(said)) reasons.push(said);
      continue;
    }
    if (hopeless(layoutIndex)) expected += weightOf(layoutIndex);
    const layoutWeight = weightOf(layoutIndex) / Math.max(1, options.shapes.length);
    for (const shape of options.shapes) {
      let reason: string | null = null;
      let laid = 0;
      let weight = layoutWeight;
      let stitched = 0;
      const onWork = (zone: Zone, share: number) => {
        laid += zoneWeight(zone) * share;
        say((finished + Math.min(laid, weight)) / expected);
      };
      // (Kept from one zone size to the next: a take-off of its own by the main that found no tree finds none there.)
      const paired = new Set<number>();
      for (const size of sizes) {
        if (Date.now() > options.deadline) { reason = TIME_RAN_OUT; break; }
        const model = new SizingModel(ctx, shape, options.unitAirflowM3h);
        // A zone of several terminals that has no clean tree from anywhere near its take-off: planned again with its
        // terminals each a zone of its own, a few times over, before the next zone size.
        const singles = new Set<number>();
        let made: ReturnType<typeof stitch> | null = null;
        for (let attempt = 0; attempt <= REPLAN_ATTEMPTS && !made?.design; attempt += 1) {
          const plan = planLayout(ctx, model, layout, size, singles, true, paired);
          if (typeof plan === 'string') { reason = plan; underMain(plan); break; }
          // (Its first plan is the weight counted beforehand; each one after is more.)
          if (stitched > 0) {
            const more = planWeight(plan);
            weight += more;
            expected += more;
          }
          stitched += 1;
          made = stitch(ctx, shape, plan, options, onWork);
          routerMs += made.ms;
          // (The zone that failed last: the earlier ones were planned again since.)
          if (!made.design && made.failed) lastStranded = made.failed.terminals.map((index) => ctx.terminals[index]!.element.id);
          if (made.design || !made.failed || Date.now() > options.deadline) break;
          // (A take-off of its own by the main with no tree: the zone it was taken from, planned again.)
          if (made.failed.near) { for (const index of made.failed.near) paired.add(index); continue; }
          if (made.failed.terminals.length < 2) break;
          for (const index of made.failed.terminals) singles.add(index);
        }
        if (made?.design) { designs.push(made.design); reason = null; break; }
        if (made) reason = made.reason;
        if (reason && !made) break;
      }
      // (Once a layout: its second shape fails for the same reason.)
      const said = reason ? `${ZONED_REASON_PREFIX[layout]}: ${reason}` : null;
      if (said && !reasons.includes(said)) reasons.push(said);
      finished += weight;
      say(finished / expected);
    }
  }
  say(1);
  for (const id of lastStranded) if (!culprits.has(id)) culprits.set(id, 'stranded');
  return { designs, reasons, routerMs, ...(designs.length || !culprits.size ? {} : { culprits: [...culprits].map(([terminalId, why]) => ({ terminalId, why })) }) };
}

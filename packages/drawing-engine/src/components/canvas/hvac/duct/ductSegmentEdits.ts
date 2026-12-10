/**
 * The edits a segment's card applies, as pure functions of the drawing. Each
 * returns every element it changes, exactly as it will be stored: the run;
 * the take-offs whose fitting follows a main's new shape (keeping the angle
 * their branch leaves at); and every branch re-anchored on its parent's new
 * wall with its end kept on its terminal; a take-off a new fitting would
 * overlap slides along its leg, just clear of it. So one command (one undo)
 * carries the whole change, and the card previews exactly what it will
 * apply. The planner derives everything else (transitions, square-to-rounds,
 * joints).
 */
import type { HvacElement, Point2D } from '../../../../types';
import { ZERO3 } from '../move/ductElasticMove';
import { moveDuctNetwork } from '../move/ductNetworkMove';

import { findAirPort } from './ductAirPorts';
import { branchTurns, errorCodes, noNewErrors, reaimBranch } from './ductBranchReaim';
import { DIVIDED_FLOW_MIN_LEG_MM, dividedFlowLegWidthMm, startCollarMm, tapAttachment, tapWindow } from './ductBranches';
import { accessDoorFor, getDuctRunPlan, inlineAccessoryLengthMm, planDuctRunSpec, type DuctFabricationPlan } from './ductFabricationPlanner';
import { branchAnchor, ductRunElementWithSpec, reanchorBranchesKeepingEnds } from './ductFollow';
import { runSectionSheetMm } from './ductGauge';
import { dot, ductLegs } from './ductGeometry';
import { insulatedSpec } from './ductInsulation';
import { ductBranchesOf, ductParentOf, type DuctBranchRef } from './ductNetwork';
import { formatRadiusRatio, radiusTakeoffRatio } from './ductRadiusTakeoff';
import { maxRoundBranchMm } from './ductRoundFittings';
import { withFlexRunout, withRigidRunout } from './ductRunouts';
import { rectangularEquivalents, roundEquivalents, sameSectionSize } from './ductSectionEquivalents';
import { splitAirflowShare } from './ductSegmentFigures';
import { sectionLabel, splitTitle, TAKEOFF_TITLES } from './ductSegments';
import type { DuctDesignSettings } from './ductSettings';
import { ductRectStepMm, ductRoundSizesMm } from './ductSizeCatalog';
import { equivalentDiameterMm } from './ductSizing';
import { formatThroatRatio, smoothYThroatRatio } from './ductSmoothY';
import { teeLeastMm } from './ductTee';
import { keptFaceLengthMm, neckForFaceMm, TERMINAL_TAG_PATTERN, terminalLabel, terminalTypeTag, typicalTerminalSpec, type DuctTerminalKind, type DuctTerminalSpigotEntry, type DuctTerminalSpigotSide } from './ductTerminalCatalog';
import { findTerminalPort, nextTerminalTag, readDuctTerminalSpec, SQUARE_BOX_TERMINAL_KINDS, terminalEnvelope, terminalSpigotPort } from './ductTerminals';
import {
  DUCT_ATTENUATOR_LENGTHS_MM,
  isRoundLeg,
  isSmoothYEnd,
  nextInlineId,
  readDuctRunSpec,
  roundLeg,
  splitAngleOf,
  splitEnd,
  withTapStyle,
  type DuctInlineAccessory,
  type DuctInlineKind,
  type DuctLeg,
  type DuctNodeOverride,
  type DuctPoint3,
  type DuctRunSpec,
  type DuctSplitAngle,
  type DuctSplitStyle,
  type DuctTapStyle,
  type DuctTeeLengths,
} from './ductTypes';

export type DuctSegmentEdit =
  /**
   * Legs of a run take new sections; `wholeBranches`: a branch made round by a main's new shape is round all along;
   * `splitStyle`: the split ending a last leg that changes shape (else a wye on a round run, a Y — or a bullhead
   * where the Y's outlets do not fit — on a rectangular one; where its outlets cannot turn to the new split, the
   * split stays as it is behind a transition); `keepSplit`: the split stays as it is, behind a transition, whatever
   * its outlets could do.
   */
  | {
    kind: 'leg-section'; runId: string; sections: ReadonlyArray<{ leg: number; section: DuctLeg }>; wholeBranches?: boolean; splitStyle?: DuctSplitStyle;
    keepSplit?: boolean;
    /** With `splitStyle` 'y' (or a wye's run made rectangular): the Y's leaving angle; else its outlets' angle now. */
    splitAngleDeg?: DuctSplitAngle;
  }
  /** A node's fitting choices (null = the project's). */
  | { kind: 'node'; runId: string; node: number; override: DuctNodeOverride | null }
  /** A branch's take-off fitting, and its first leg with it (a round collar takes a round branch). */
  | { kind: 'tap'; runId: string; style: DuctTapStyle; radiusRatio?: number; firstLeg?: DuctLeg }
  /** A tee's lengths; null: back to where the sections put its joints. */
  | { kind: 'tap-tee'; runId: string; tee: DuctTeeLengths | null }
  /** The volume damper after a take-off, or the flexible connector at the unit. */
  | { kind: 'start'; runId: string; vcd?: boolean; connector?: boolean }
  /** A split's style; a Y's leaving angle (90° unless given). Outlets that leave at a new angle turn, keeping their ends. */
  | { kind: 'split'; runId: string; style: DuctSplitStyle; angleDeg?: DuctSplitAngle }
  /** A divided-flow Y's splitter at `share` (the +1 side's share of the air); its outlets' runs follow, keeping their ends. */
  | { kind: 'split-share'; runId: string; share: number }
  /** A smooth Y's throats at `throatRatio` (r/W of each outlet's width): its outlets' runs follow, their ends kept. */
  | { kind: 'split-throat'; runId: string; throatRatio: number }
  /** A fire damper at a wall crossing (null = as the project's policy says). */
  | { kind: 'fire-damper'; runId: string; key: string; fireDamper: boolean | null; byPolicy: boolean }
  | { kind: 'end'; runId: string; end: 'end-cap' | 'open' }
  /** The whole run's insulation (mm of nitrile rubber; 0: bare). */
  | { kind: 'insulation'; runId: string; thicknessMm: number }
  /** The runout to the terminal the run ends on: flexible, or rigid (spiral duct, dropping onto the spigot's axis). */
  | { kind: 'runout'; runId: string; flex: boolean }
  /**
   * The terminal a run ends on: another face of its service, another neck (its runout follows), its design airflow,
   * its collar on its box's side or on top (its runout follows: a flexible one re-curves, a rigid one is re-made).
   */
  | { kind: 'terminal'; terminalId: string; face?: DuctTerminalKind; neckMm?: number; airflowM3h?: number | null; spigotEntry?: DuctTerminalSpigotEntry }
  /** A take-off moved along its main leg (mm from the leg's start); its branch keeps its end. */
  | { kind: 'tap-station'; runId: string; stationMm: number }
  /** A flexible runout of a given length: the rigid duct before it runs on or stops short. */
  | { kind: 'runout-length'; runId: string; flexMm: number }
  /**
   * An accessory moved along its leg (its centre, mm from the leg's start), or an access door of another size.
   * `exact`: exactly there (a drag: the planner says when it overlaps a fitting); else at the clear spot nearest.
   */
  | { kind: 'inline-move'; runId: string; id: string; stationMm: number; exact?: boolean }
  | { kind: 'inline-door'; runId: string; id: string; doorMm: number }
  /** An accessory set into a leg's straight, at the clear spot nearest `stationMm` (along the leg). */
  | { kind: 'inline-add'; runId: string; accessory: Omit<DuctInlineAccessory, 'id'> }
  | { kind: 'inline-remove'; runId: string; id: string }
  /** A sound attenuator's catalogue length. */
  | { kind: 'inline-length'; runId: string; id: string; lengthMm: number }
  /**
   * A transition (a change of section on a level straight) moved along its straight: `node` is the vertex it starts
   * at now (leg `node` starts with it); `alongMm` where it is asked to start, measured from where the section before
   * it begins on the straight (an elbow, the collar, or the change of section before it: see transitionStretch). It
   * stays on its straight; take-offs and accessories on it keep their places (the planner says when it meets one).
   */
  | { kind: 'transition-move'; runId: string; node: number; alongMm: number }
  /**
   * A straight (or a riser) of a given length: the run re-solved elastically with it fixed: its ends stay on
   * what they are fixed to, the change taken up downstream first (straights running the same way, flexible
   * runouts); its branches follow their parent's wall and keep their terminals. `grow` 'start': the straight
   * grows at its start instead (the run after it held, the change taken up upstream).
   */
  | { kind: 'leg-length'; runId: string; legIndex: number; lengthMm: number; grow?: 'end' | 'start' };

export interface DuctSegmentEditResult {
  /** The piece the edit moved, by its key now (a transition whose vertex is numbered anew): the card follows it. */
  refocus?: { runId: string; key: string };
  /** Every element the edit changes, as it will be stored (empty when refused). */
  updates: HvacElement[];
  /** What else changes, in the designer's words ("The take-off to SAD-2 becomes a conical tee"). */
  notes: string[];
  /** Why it cannot be made. */
  refused?: string;
  /** The undo step's name. */
  action: string;
}

const refuse = (refused: string): DuctSegmentEditResult => ({ updates: [], notes: [], refused, action: '' });

/** A split as a sentence names it: "a wye", "a Y junction", "a Y split", "a bullhead tee". */
/** `divided`: a 90° Y drawn before the smooth Y with its splitter (a stored share): two elbows, not one body. */
const splitNoun = (style: DuctSplitStyle, angle: DuctSplitAngle, divided = false): string =>
  (style === 'wye' ? 'wye' : style === 'bullhead' ? 'bullhead tee' : angle === 45 ? 'Y junction' : divided ? 'Y split' : 'smooth Y');

/** Round sizes a branch may take when a main turns round (the stock, else the usual spiral sizes). */
const DEFAULT_STOCK = [100, 125, 150, 160, 200, 250, 300, 315, 355, 400, 450, 500];

/**
 * The take-off fitting on a main that changes shape, leaving at the same
 * angle: rectangular → round main: shoe → conical tee, straight / spin-in →
 * 90° tee, conical → conical tee; round → rectangular: tee → spin-in,
 * conical tee → conical collar where the main is high enough for its cone
 * (Ø + flare + 20, as the sizing takes it) else a spin-in. A 45° lateral has
 * no square counterpart: it becomes a spin-in and its branch turns with it
 * (re-aimed, ductBranchReaim).
 */
export function tapStyleForMain(
  style: DuctTapStyle,
  roundMain: boolean,
  main: DuctLeg,
  branchDiameterMm: number,
  settings: Pick<DuctDesignSettings, 'conicalFlareMm'>,
): { style: DuctTapStyle } | { refused: string } {
  if (roundMain) {
    if (style === 'shoe-45' || style === 'radius' || style === 'conical') return { style: 'round-conical' };
    if (style === 'straight' || style === 'spin-in') return { style: 'round-tee' };
    return { style };
  }
  if (style === 'round-tee') return { style: 'spin-in' };
  if (style === 'round-conical') return { style: branchDiameterMm + settings.conicalFlareMm + 20 <= main.heightMm + 0.5 ? 'conical' : 'spin-in' };
  if (style === 'round-lateral') return { style: 'spin-in' };
  return { style };
}

/** The round section a rectangular branch takes off a round main: its equal-friction size, at most ⅔ of the main (S3.4). */
export function roundBranchFor(branch: DuctLeg, mainDiameterMm: number, stockMm: readonly number[]): DuctLeg {
  if (isRoundLeg(branch)) return branch;
  const stock = stockMm.length ? stockMm : DEFAULT_STOCK;
  const cap = maxRoundBranchMm(mainDiameterMm);
  const wanted = roundEquivalents(branch, stock).atOrAbove?.diameterMm ?? Math.min(branch.widthMm, branch.heightMm);
  const fitting = [...stock].sort((a, b) => b - a).find((size) => size <= Math.min(wanted, cap) + 0.5);
  return roundLeg(fitting ?? Math.min(wanted, cap));
}

function labelOf(element: HvacElement, spec: DuctRunSpec, scene: readonly HvacElement[]): string {
  const what = spec.start.kind === 'split-branch' ? 'The split\'s outlet' : 'The take-off';
  if (spec.end.kind === 'terminal') {
    const terminalId = spec.end.terminalId;
    const terminal = scene.find((candidate) => candidate.id === terminalId);
    if (terminal) return `${what} to ${terminal.label || (readDuctTerminalSpec(terminal)?.kind ?? 'a terminal')}`;
  }
  return spec.start.kind === 'split-branch' ? `The split's ${spec.start.side === 1 ? 'left' : 'right'} outlet` : 'The take-off';
}

/** Whether the run ends on a flexible runout (its last leg is the runout's, not the run's). */
function flexTail(spec: DuctRunSpec): boolean {
  return spec.end.kind === 'terminal' && spec.end.flex && spec.path.length >= 2;
}

/** The legs a run's size applies to: every leg but a flexible runout's. */
export function rigidLegIndices(spec: DuctRunSpec): number[] {
  const count = spec.legs.length - (flexTail(spec) ? 1 : 0);
  return Array.from({ length: Math.max(0, count) }, (_, index) => index);
}

const STATION_STEP_MM = 10;

/**
 * Take-offs a changed run's new fittings would overlap slide along their leg,
 * just clear of them (and of each other): the planner's own rule (each
 * window, with its margin, within the leg's straight part, none overlapping).
 * Where a leg has no room for them all, they stay and the planner reports it.
 */
function makeRoomForTaps(scene: readonly HvacElement[], changed: Map<string, HvacElement>, settings: DuctDesignSettings, notes: string[]): void {
  const withChanges = () => scene.map((element) => changed.get(element.id) ?? element);
  for (const [runId, element] of [...changed]) {
    const spec = readDuctRunSpec(element);
    if (!spec || spec.legacy) continue;
    const taps = ductBranchesOf(runId, withChanges()).filter((branch) => branch.start.kind === 'tap');
    if (taps.length === 0) continue;
    const plan = planDuctRunSpec(runId, spec, { settings, scene: withChanges() });
    const legsWithClash = new Set(plan.issues.filter((issue) => issue.code === 'DU_TAP_CLASH' && issue.legIndex !== undefined).map((issue) => issue.legIndex!));
    if (legsWithClash.size === 0) continue;
    const legs = ductLegs(spec);
    const legStart = legs.map((_, index) => legs.slice(0, index).reduce((total, leg) => total + leg.lengthMm, 0));
    for (const legIndex of legsWithClash) {
      const straight = plan.pieces.filter((piece) => piece.legIndex === legIndex && (piece.kind === 'straight' || piece.kind === 'fire-damper'));
      if (straight.length === 0) continue;
      const zoneFrom = Math.min(...straight.map((piece) => piece.stationStartMm)) - legStart[legIndex]!;
      const zoneTo = Math.max(...straight.map((piece) => piece.stationEndMm)) - legStart[legIndex]!;
      const sheet = runSectionSheetMm(spec, spec.legs[legIndex]!, settings);
      const windows = taps.filter((branch) => branch.start.kind === 'tap' && branch.start.legIndex === legIndex).flatMap((branch) => {
        const start = branch.spec.start as Extract<DuctRunSpec['start'], { kind: 'tap' }>;
        const attachment = tapAttachment(spec, start, branch.spec.legs[0]!, sheet, settings);
        return attachment ? [{ branch, start, ...tapWindow(attachment, start, settings) }] : [];
      }).sort((a, b) => a.from - b.from);
      // Push each clear of the start fittings and the one before it; then, from the far end, clear of the end fittings.
      const shifts = windows.map(() => 0);
      let cursor = zoneFrom;
      windows.forEach((window, index) => {
        shifts[index] = Math.max(0, cursor - window.from);
        cursor = window.to + shifts[index]!;
      });
      let limit = zoneTo;
      for (let index = windows.length - 1; index >= 0; index -= 1) {
        const end = windows[index]!.to + shifts[index]!;
        if (end > limit) shifts[index] = shifts[index]! - (end - limit);
        limit = windows[index]!.from + shifts[index]!;
      }
      if (windows.length === 0 || windows[0]!.from + shifts[0]! < zoneFrom - 0.5) continue;
      windows.forEach((window, index) => {
        const shift = shifts[index]!;
        if (Math.abs(shift) < 0.5) return;
        // Whole steps, rounded away from the fitting it clears.
        const rounded = shift > 0 ? Math.ceil(shift / STATION_STEP_MM) * STATION_STEP_MM : Math.floor(shift / STATION_STEP_MM) * STATION_STEP_MM;
        const current = changed.get(window.branch.element.id) ?? window.branch.element;
        const branchSpec = readDuctRunSpec(current)!;
        if (branchSpec.start.kind !== 'tap') return;
        changed.set(current.id, ductRunElementWithSpec(current, { ...branchSpec, start: { ...branchSpec.start, stationMm: window.start.stationMm + rounded } }));
        notes.push(`${labelOf(current, branchSpec, scene)} slides ${Math.abs(rounded)} mm ${rounded > 0 ? 'on' : 'back'} along the main, clear of its fittings`);
      });
    }
  }
}

/** The scene with `changed` in place, take-offs clear of new fittings, then every branch re-anchored keeping its end. */
function settle(scene: readonly HvacElement[], changed: Map<string, HvacElement>, settings: DuctDesignSettings, notes: string[] = []): HvacElement[] {
  makeRoomForTaps(scene, changed, settings, notes);
  const withChanges = scene.map((element) => changed.get(element.id) ?? element);
  const followers = reanchorBranchesKeepingEnds(withChanges, changed, settings);
  const merged = new Map(changed);
  for (const follower of followers) merged.set(follower.id, follower);
  return [...merged.values()];
}

/**
 * Branches of `parentId` whose fitting now leaves at another angle turn with it
 * (re-aimed: start on the new fitting, rejoining their route), in `changed`.
 * The reason when one cannot.
 */
function reaimTurningBranches(scene: readonly HvacElement[], settings: DuctDesignSettings, parentId: string, changed: Map<string, HvacElement>, notes: string[]): string | null {
  const withChanges = scene.map((element) => changed.get(element.id) ?? element);
  const parent = changed.get(parentId) ?? scene.find((element) => element.id === parentId);
  const parentSpec = parent ? readDuctRunSpec(parent) : null;
  if (!parent || !parentSpec) return null;
  for (const branch of ductBranchesOf(parentId, withChanges)) {
    if (!branchTurns(parentSpec, branch.spec, settings)) continue;
    const aimed = reaimBranch(withChanges, settings, parent, parentSpec, branch.element, branch.spec);
    const label = labelOf(branch.element, branch.spec, scene);
    if (!aimed) return `${label}: no route lets it leave at its new angle and keep its end (redraw its first leg)`;
    changed.set(branch.element.id, ductRunElementWithSpec(branch.element, aimed.spec));
    for (const element of aimed.subBranches) changed.set(element.id, element);
    notes.push(`${label}: ${aimed.note}`);
  }
  return null;
}

/** A split's outlet branch in the split's new shape: round off a wye, rectangular (within the run's height, and for a Y half its width) off a Y or bullhead. */
function outletSection(first: DuctLeg, main: DuctLeg, round: boolean, outlets: number, settings: DuctDesignSettings): DuctLeg | null {
  if (round) {
    if (isRoundLeg(first)) return first;
    const catalogue = ductRoundSizesMm(settings);
    const stock = catalogue.length ? catalogue : DEFAULT_STOCK;
    const wanted = roundEquivalents(first, stock).atOrAbove?.diameterMm ?? Math.min(first.widthMm, first.heightMm);
    const fitting = [...stock].sort((a, b) => b - a).find((size) => size <= Math.min(wanted, main.diameterMm ?? main.widthMm) + 0.5);
    return roundLeg(fitting ?? wanted);
  }
  if (!isRoundLeg(first)) return first;
  const rects = rectangularEquivalents(first.diameterMm!, { maxHeightMm: main.heightMm, maxAspect: settings.aspectRatioAdvisory, stepMm: ductRectStepMm(settings) });
  const share = main.widthMm / Math.max(1, outlets);
  const flat = rects.find((leg) => leg.widthMm <= share + 0.5);
  if (flat) return flat;
  // None lies flat within its share of the run's width (a Y's outlets sit side by side): standing at the run's own
  // height, as narrow as keeps its friction; else its share of the width at that height (the run's own velocity).
  const height = main.heightMm;
  for (let width = 50; width <= share + 0.5; width += 10) {
    if (equivalentDiameterMm({ widthMm: width, heightMm: height }) >= first.diameterMm! - 0.5) return { widthMm: width, heightMm: height };
  }
  return share >= 50 ? { widthMm: Math.floor(share / 10) * 10, heightMm: height } : rects[0] ?? null;
}

/** A take-off on a main leg that changes shape: its fitting follows (and a rectangular branch off a main made round, its first leg); the reason when it cannot. */
function tapOnNewMain(
  scene: readonly HvacElement[], settings: DuctDesignSettings, branch: DuctBranchRef, section: DuctLeg, wholeBranches: boolean | undefined, notes: string[],
): HvacElement | string {
  if (branch.start.kind !== 'tap') return '';
  const label = labelOf(branch.element, branch.spec, scene);
  let branchLegs = branch.spec.legs;
  const first = branchLegs[0]!;
  if (isRoundLeg(section) && !isRoundLeg(first)) {
    const round = roundBranchFor(first, section.diameterMm!, ductRoundSizesMm(settings));
    const tail = flexTail(branch.spec) ? branchLegs.length - 1 : branchLegs.length;
    branchLegs = branchLegs.map((leg, index) => (index === 0 || (wholeBranches && index < tail && !isRoundLeg(leg)) ? round : leg));
    notes.push(`${label}: its ${wholeBranches ? 'duct' : 'first leg'} becomes ${sectionLabel(round)} (was ${sectionLabel(first)})`);
  }
  const mapped = tapStyleForMain(branch.start.style, isRoundLeg(section), section, branchLegs[0]!.diameterMm ?? branchLegs[0]!.heightMm, settings);
  if ('refused' in mapped) return `${label}: ${mapped.refused}.`;
  if (mapped.style !== branch.start.style) notes.push(`${label} becomes a ${TAKEOFF_TITLES[mapped.style].toLowerCase().replace(/ \(y\)$/, '')}`);
  return ductRunElementWithSpec(branch.element, { ...branch.spec, legs: branchLegs, start: withTapStyle(branch.start, mapped.style) });
}

/** Radius ratios an elbow is tightened through to fit legs the edit left too short (then turning vanes, on a 90° turn). */
const FIT_RATIOS = [1.25, 1, 0.75] as const;

/**
 * Elbows of `runId` (in `changed`) whose legs the edit left too short — a round
 * run made rectangular takes wider elbows: each at either end of such a leg
 * takes the largest radius ratio that lets the leg fit (and breaks no rule the
 * run did not break before), else square with turning vanes where it turns
 * 90°. Notes say which.
 */
function fitElbows(scene: readonly HvacElement[], settings: DuctDesignSettings, runId: string, changed: Map<string, HvacElement>, before: Map<string, number>, notes: string[]): void {
  const withChanges = () => scene.map((element) => changed.get(element.id) ?? element);
  let spec = readDuctRunSpec(changed.get(runId)!)!;
  let plan = planDuctRunSpec(runId, spec, { settings, scene: withChanges() });
  if ((errorCodes(plan).get('DU_LEG_TOO_SHORT') ?? 0) <= (before.get('DU_LEG_TOO_SHORT') ?? 0)) return;
  const short = [...new Set(plan.issues.filter((issue) => issue.code === 'DU_LEG_TOO_SHORT' && issue.legIndex !== undefined).map((issue) => issue.legIndex!))];
  for (const legIndex of short) {
    for (const node of [legIndex, legIndex + 1]) {
      const piece = plan.pieces.find((candidate) => candidate.kind === 'elbow' && candidate.nodeIndex === node);
      const elbow = piece?.elbow;
      if (!elbow || elbow.style === 'square-vaned' || !plan.issues.some((issue) => issue.code === 'DU_LEG_TOO_SHORT' && issue.legIndex === legIndex)) continue;
      const override = spec.nodeOverrides[String(node)] ?? {};
      const ratioNow = (elbow.inPlaneMm ?? piece!.widthMm) > 0 ? elbow.centrelineRadiusMm / (elbow.inPlaneMm ?? piece!.widthMm) : 1.5;
      const tries: DuctNodeOverride[] = [
        ...FIT_RATIOS.filter((ratio) => ratio < ratioNow - 0.01).map((ratio) => ({ ...override, ...(elbow.style === 'gored' ? {} : { elbowStyle: 'radius' as const }), centrelineRatio: ratio })),
        ...(elbow.style !== 'gored' && Math.abs(elbow.angleDeg - 90) < 1 ? [{ ...override, elbowStyle: 'square-vaned' as const, centrelineRatio: undefined }] : []),
      ];
      for (const attempt of tries) {
        const cleaned = Object.fromEntries(Object.entries(attempt).filter(([, value]) => value !== undefined)) as DuctNodeOverride;
        const next: DuctRunSpec = { ...spec, nodeOverrides: { ...spec.nodeOverrides, [String(node)]: cleaned } };
        const nextPlan = planDuctRunSpec(runId, next, { settings, scene: withChanges() });
        const counts = errorCodes(nextPlan);
        if (nextPlan.issues.some((issue) => issue.code === 'DU_LEG_TOO_SHORT' && issue.legIndex === legIndex)) continue;
        // Tighter, but within the rules: no error the run did not have, bar the legs still too short elsewhere.
        if (![...counts].every(([code, count]) => code === 'DU_LEG_TOO_SHORT' || count <= (before.get(code) ?? 0))) continue;
        spec = next;
        plan = nextPlan;
        changed.set(runId, ductRunElementWithSpec(changed.get(runId)!, next));
        notes.push(attempt.elbowStyle === 'square-vaned'
          ? `The elbow at node ${node} is square with turning vanes, to fit its legs`
          : `The elbow at node ${node} takes ${elbow.style === 'gored' ? 'R/D' : 'R/W'} ${attempt.centrelineRatio} to fit its legs`);
        break;
      }
    }
  }
}

/** The neck kept before a split (mm): at least this, lengthened in these steps; the leg before it keeps at least this. */
const NECK_MIN_MM = 150;
const NECK_STEP_MM = 50;
const NECK_LEAVE_MM = 150;

/**
 * A last leg that changes shape while its split stays as it is: the leg is cut
 * by a straight-through vertex, the part before it in the new section and a
 * neck of the old one into the split — the planner lays the transition between
 * them at the vertex. The neck is the shortest (in 50 mm steps) that plans
 * with no new error. Take-offs and accessories on the neck move onto it;
 * the split and its outlets do not change.
 */
function keepSplitBehindTransition(
  scene: readonly HvacElement[], settings: DuctDesignSettings, element: HvacElement, spec: DuctRunSpec, legs: DuctLeg[], legSet: ReadonlySet<number>,
  edit: Extract<DuctSegmentEdit, { kind: 'leg-section' }>, action: string,
): DuctSegmentEditResult {
  if (spec.end.kind !== 'split') return refuse('The run does not end in a split.');
  const last = spec.legs.length - 1;
  const geometry = ductLegs(spec)[last];
  const a = spec.path[last];
  const b = spec.path[last + 1];
  if (!geometry || !a || !b || geometry.vertical || geometry.sloped) return refuse('The split ends a leg that is not level: redraw its last leg.');
  const oldSection = spec.legs[last]!;
  const newSection = legs[last]!;
  const splitName = splitNoun(spec.end.style, splitAngleOf(spec.end), spec.end.share !== undefined);
  const transitionName = isRoundLeg(oldSection) ? 'square-to-round' : 'round-to-square';
  const before = errorCodes(planDuctRunSpec(element.id, spec, { settings, scene }));
  const taps = ductBranchesOf(element.id, scene).filter((branch) => branch.start.kind === 'tap');
  // Node overrides past the cut move one on (none sit there on a split-ended run, but keep them whole).
  const nodeOverrides = Object.fromEntries(Object.entries(spec.nodeOverrides).map(([key, value]) => [Number(key) > last ? String(Number(key) + 1) : key, value]));
  for (let neck = NECK_MIN_MM; neck <= geometry.lengthMm - NECK_LEAVE_MM; neck += NECK_STEP_MM) {
    const cut = geometry.lengthMm - neck;
    const vertex = at({ x: a.x + geometry.direction.x * cut, y: a.y + geometry.direction.y * cut }, a.z);
    let next: DuctRunSpec = {
      ...spec, path: [...spec.path.slice(0, last + 1), vertex, ...spec.path.slice(last + 1)], legs: [...legs.slice(0, last), newSection, oldSection], nodeOverrides,
    };
    if (next.inline?.length) {
      next = { ...next, inline: next.inline.map((item) => (item.legIndex === last && item.stationMm > cut ? { ...item, legIndex: last + 1, stationMm: item.stationMm - cut } : item)) };
    }
    const notes: string[] = [];
    const changed = new Map<string, HvacElement>([[element.id, ductRunElementWithSpec(element, next)]]);
    let refusal: string | null = null;
    for (const branch of taps) {
      if (branch.start.kind !== 'tap') continue;
      const start = branch.start;
      if (start.legIndex === last && start.stationMm > cut) {
        changed.set(branch.element.id, ductRunElementWithSpec(branch.element, { ...branch.spec, start: { ...start, legIndex: last + 1, stationMm: start.stationMm - cut } }));
        continue;
      }
      if (!legSet.has(start.legIndex) || isRoundLeg(spec.legs[start.legIndex]) === isRoundLeg(legs[start.legIndex])) continue;
      const mapped = tapOnNewMain(scene, settings, branch, legs[start.legIndex]!, edit.wholeBranches, notes);
      if (typeof mapped === 'string') {
        refusal = mapped;
        break;
      }
      changed.set(mapped.id, mapped);
    }
    if (refusal) return refuse(refusal);
    const turned = reaimTurningBranches(scene, settings, element.id, changed, notes);
    if (turned) return refuse(`${turned}.`);
    fitElbows(scene, settings, element.id, changed, before, notes);
    const plan = planDuctRunSpec(element.id, readDuctRunSpec(changed.get(element.id)!)!, { settings, scene: scene.map((candidate) => changed.get(candidate.id) ?? candidate) });
    if (!noNewErrors(before, errorCodes(plan))) continue;
    notes.unshift(`The ${splitName} stays as it is: the duct turns back to ${sectionLabel(oldSection)} through a ${transitionName} ${Math.round(neck)} mm before it`);
    return { updates: settle(scene, changed, settings, notes), notes, action };
  }
  return refuse(`No room before the ${splitName} for a ${transitionName}: its last leg is too short (${Math.round(geometry.lengthMm)} mm).`);
}

function editLegSection(scene: readonly HvacElement[], settings: DuctDesignSettings, edit: Extract<DuctSegmentEdit, { kind: 'leg-section' }>): DuctSegmentEditResult {
  const element = scene.find((candidate) => candidate.id === edit.runId);
  const spec = element ? readDuctRunSpec(element) : null;
  if (!element || !spec) return refuse('The run is no longer in the drawing.');
  if (spec.legacy) return refuse('An old straight duct stub: redraw it as a duct run to change its size.');
  if (spec.locked) return refuse('The run is locked: unlock it to change its size.');
  const allowed = new Set(rigidLegIndices(spec));
  const clean = (section: DuctLeg): DuctLeg => (isRoundLeg(section) ? roundLeg(section.diameterMm!) : { widthMm: section.widthMm, heightMm: section.heightMm });
  const bySection = new Map(edit.sections.filter((entry) => allowed.has(entry.leg)).map((entry) => [entry.leg, clean(entry.section)]));
  const legSet = new Set(bySection.keys());
  if (legSet.size === 0) return refuse('That part of the run has no section of its own.');
  const legs = spec.legs.map((leg, index) => bySection.get(index) ?? leg);
  const lastRigid = Math.max(...allowed);
  const sizes = [...new Set([...bySection.values()].map(sectionLabel))];
  const what = legSet.size === allowed.size && allowed.size > 1 ? 'run' : legSet.size > 1 ? `${legSet.size} legs` : `leg ${[...legSet][0]! + 1}`;
  const action = `Duct ${what}: ${sizes.length === 1 ? sizes[0] : sizes.join(', ')}`;
  const splitChanges = spec.end.kind === 'split' && legSet.has(lastRigid) && isRoundLeg(spec.legs[lastRigid]) !== isRoundLeg(legs[lastRigid]);
  if (splitChanges && edit.keepSplit) return keepSplitBehindTransition(scene, settings, element, spec, legs, legSet, edit, action);
  const converted = convertSections(scene, settings, element, spec, legs, legSet, lastRigid, edit, action);
  // A split whose outlets cannot take the new fitting (no route turns them) stays as it is, behind a transition
  // (unless a split style was asked for).
  if (!converted.refused || !splitChanges || edit.splitStyle) return converted;
  const kept = keepSplitBehindTransition(scene, settings, element, spec, legs, legSet, edit, action);
  return kept.refused ? converted : kept;
}

/** The legs' new sections with the fittings following: a split's style and its outlets, take-offs, branches that turn, elbows that must fit. */
function convertSections(
  scene: readonly HvacElement[], settings: DuctDesignSettings, element: HvacElement, spec: DuctRunSpec, legs: DuctLeg[], legSet: ReadonlySet<number>, lastRigid: number,
  edit: Extract<DuctSegmentEdit, { kind: 'leg-section' }>, action: string,
): DuctSegmentEditResult {
  const notes: string[] = [];
  let end = spec.end;
  // A split at the end of a last leg that changes shape: a wye on a round run; a Y (a bullhead where the Y's
  // outlets would not fit side by side) on a rectangular one. Its outlets take the new shape and turn with it.
  const outletChanges: Array<{ element: HvacElement; spec: DuctRunSpec }> = [];
  if (end.kind === 'split' && legSet.has(lastRigid) && isRoundLeg(spec.legs[lastRigid]) !== isRoundLeg(legs[lastRigid])) {
    const round = isRoundLeg(legs[lastRigid]);
    const main = legs[lastRigid]!;
    const outlets = ductBranchesOf(element.id, scene).filter((branch) => branch.start.kind === 'split-branch');
    let style: DuctSplitStyle = round ? 'wye' : edit.splitStyle && edit.splitStyle !== 'wye' ? edit.splitStyle : 'y';
    // A rectangular Y leaves at the angle its outlets leave now — a wye's 45°: a Y junction — unless another is asked.
    const angle: DuctSplitAngle = edit.splitAngleDeg ?? splitAngleOf(spec.end);
    for (const outlet of outlets) {
      const section = outletSection(outlet.spec.legs[0]!, main, round, outlets.length, settings);
      if (!section) return refuse(`${labelOf(outlet.element, outlet.spec, scene)}: no ${round ? 'round' : 'rectangular'} outlet of its friction fits the run.`);
      const tail = flexTail(outlet.spec) ? outlet.spec.legs.length - 1 : outlet.spec.legs.length;
      const branchLegs = outlet.spec.legs.map((leg, index) => (index === 0 || (edit.wholeBranches && index < tail && isRoundLeg(leg) !== round) ? section : leg));
      if (sectionLabel(section) !== sectionLabel(outlet.spec.legs[0]!)) {
        notes.push(`${labelOf(outlet.element, outlet.spec, scene)}: its first leg becomes ${sectionLabel(section)} (was ${sectionLabel(outlet.spec.legs[0]!)})`);
      }
      outletChanges.push({ element: outlet.element, spec: { ...outlet.spec, legs: branchLegs } });
    }
    if (style === 'y' && angle === 90) {
      // A smooth Y at the project's proportions: each outlet on its own bend, its heels meeting at the crotch.
      end = splitEnd('y', 90, null, false, smoothYThroatRatio(undefined, settings.elbowCentrelineRatio));
    } else {
      // A Y junction divides the flow: its splitter at the outlets' airflow ratio; a bullhead where a leg of it would be too narrow.
      const share = style === 'y' ? splitShareFor(scene, settings, element.id, outletChanges.map((outlet) => outlet.spec)) : null;
      if (style === 'y' && share !== null && !edit.splitStyle
        && Math.min(dividedFlowLegWidthMm(main.widthMm, share, 1), dividedFlowLegWidthMm(main.widthMm, share, -1)) < DIVIDED_FLOW_MIN_LEG_MM) style = 'bullhead';
      end = splitEnd(style, style === 'y' ? angle : 90, style === 'y' ? share : null);
    }
    notes.push(`The split becomes a ${splitNoun(style, style === 'y' ? angle : 90)}`);
  }
  const changed = new Map<string, HvacElement>([[element.id, ductRunElementWithSpec(element, { ...spec, legs, end })]]);
  for (const outlet of outletChanges) changed.set(outlet.element.id, ductRunElementWithSpec(outlet.element, outlet.spec));
  for (const branch of ductBranchesOf(element.id, scene)) {
    if (branch.start.kind !== 'tap' || !legSet.has(branch.start.legIndex)) continue;
    if (isRoundLeg(spec.legs[branch.start.legIndex]) === isRoundLeg(legs[branch.start.legIndex])) continue;
    const mapped = tapOnNewMain(scene, settings, branch, legs[branch.start.legIndex]!, edit.wholeBranches, notes);
    if (typeof mapped === 'string') return refuse(mapped);
    changed.set(mapped.id, mapped);
  }
  // Branches whose fitting now leaves at another angle (a lateral off a main made rectangular, a split's outlets) turn with it.
  const turned = reaimTurningBranches(scene, settings, element.id, changed, notes);
  if (turned) return refuse(`${turned}.`);
  fitElbows(scene, settings, element.id, changed, errorCodes(planDuctRunSpec(element.id, spec, { settings, scene })), notes);
  return { updates: settle(scene, changed, settings, notes), notes, action };
}

function editNode(scene: readonly HvacElement[], settings: DuctDesignSettings, edit: Extract<DuctSegmentEdit, { kind: 'node' }>): DuctSegmentEditResult {
  const element = scene.find((candidate) => candidate.id === edit.runId);
  const spec = element ? readDuctRunSpec(element) : null;
  if (!element || !spec) return refuse('The run is no longer in the drawing.');
  if (spec.locked) return refuse('The run is locked: unlock it to change its fittings.');
  const nodeOverrides = { ...spec.nodeOverrides };
  const cleaned = edit.override
    ? Object.fromEntries(Object.entries(edit.override).filter(([, value]) => value !== undefined)) as DuctNodeOverride
    : {};
  if (Object.keys(cleaned).length === 0) delete nodeOverrides[String(edit.node)];
  else nodeOverrides[String(edit.node)] = cleaned;
  const changed = new Map([[element.id, ductRunElementWithSpec(element, { ...spec, nodeOverrides })]]);
  const notes: string[] = [];
  return { updates: settle(scene, changed, settings, notes), notes, action: `Duct fitting at node ${edit.node}` };
}

function editTap(scene: readonly HvacElement[], settings: DuctDesignSettings, edit: Extract<DuctSegmentEdit, { kind: 'tap' }>): DuctSegmentEditResult {
  const element = scene.find((candidate) => candidate.id === edit.runId);
  const spec = element ? readDuctRunSpec(element) : null;
  if (!element || !spec) return refuse('The run is no longer in the drawing.');
  if (spec.start.kind !== 'tap') return refuse('This run does not start on a take-off.');
  if (spec.locked) return refuse('The run is locked: unlock it to change its take-off.');
  const parent = ductParentOf(spec, scene);
  const parentSpec = parent ? readDuctRunSpec(parent) : null;
  if (!parent || !parentSpec) return refuse('The run this branch was taken off is missing.');
  const legs = edit.firstLeg ? [edit.firstLeg, ...spec.legs.slice(1)] : spec.legs;
  let next: DuctRunSpec = { ...spec, legs, start: withTapStyle(spec.start, edit.style, edit.radiusRatio) };
  const notes = edit.firstLeg && sectionLabel(edit.firstLeg) !== sectionLabel(spec.legs[0]!)
    ? [`Its first leg becomes ${sectionLabel(edit.firstLeg)} (was ${sectionLabel(spec.legs[0]!)})`] : [];
  const changed = new Map<string, HvacElement>();
  // A fitting that leaves at another angle (a lateral ↔ a 90° tee): the branch turns with it, keeping its end.
  if (branchTurns(parentSpec, next, settings)) {
    const aimed = reaimBranch(scene, settings, parent, parentSpec, element, next);
    if (!aimed) return refuse('No route lets the branch leave at the new angle and keep its end: redraw its first leg.');
    next = aimed.spec;
    for (const sub of aimed.subBranches) changed.set(sub.id, sub);
    notes.push(`The branch turns with it: ${aimed.note}`);
  }
  changed.set(element.id, ductRunElementWithSpec(element, next));
  const named = edit.style === 'radius' ? `${TAKEOFF_TITLES.radius}, r/W ${formatRadiusRatio(radiusTakeoffRatio(edit.radiusRatio))}` : TAKEOFF_TITLES[edit.style];
  return { updates: settle(scene, changed, settings, notes), notes, action: `Duct take-off: ${named}` };
}

function editTapTee(scene: readonly HvacElement[], settings: DuctDesignSettings, edit: Extract<DuctSegmentEdit, { kind: 'tap-tee' }>): DuctSegmentEditResult {
  const element = scene.find((candidate) => candidate.id === edit.runId);
  const spec = element ? readDuctRunSpec(element) : null;
  if (!element || !spec) return refuse('The run is no longer in the drawing.');
  const start = spec.start;
  if (start.kind !== 'tap' || start.style !== 'radius') return refuse('Only a radius take-off is a tee.');
  if (spec.locked) return refuse('The run is locked: unlock it to change its tee.');
  const parent = ductParentOf(spec, scene);
  if (!parent) return refuse('The run this branch was taken off is missing.');
  if (readDuctRunSpec(parent)?.locked) return refuse('The main is locked: unlock it to move the tee\'s joints on it.');
  const least = teeLeastMm(start, spec.legs[0]!, settings);
  if (edit.tee?.beforeMm !== undefined && edit.tee.beforeMm < least.beforeMm - 0.5) return refuse(`The main part is at least ${Math.ceil(least.beforeMm)} mm on this side: its sweep and the margin to the joint.`);
  if (edit.tee?.afterMm !== undefined && edit.tee.afterMm < least.afterMm - 0.5) return refuse(`The main part is at least ${Math.ceil(least.afterMm)} mm on this side: half the branch and the margin to the joint.`);
  if (edit.tee?.branchMm !== undefined && edit.tee.branchMm < least.branchMm - 0.5) return refuse(`The branch part is at least ${Math.ceil(least.branchMm)} mm: its sweep, neck and damper.`);
  const { tee: _was, ...rest } = start;
  const set = edit.tee && Object.keys(edit.tee).length ? { tee: edit.tee } : {};
  const changed = new Map([[element.id, ductRunElementWithSpec(element, { ...spec, start: { ...rest, ...set } })]]);
  const notes: string[] = [];
  const updates = settle(scene, changed, settings, notes);
  // The main's joints are its own: it goes with the edit, so a preview redraws them.
  return { updates: updates.some((update) => update.id === parent.id) ? updates : [...updates, parent], notes, action: set.tee ? 'Tee size' : 'Tee size back to automatic' };
}

function editStart(scene: readonly HvacElement[], settings: DuctDesignSettings, edit: Extract<DuctSegmentEdit, { kind: 'start' }>): DuctSegmentEditResult {
  const element = scene.find((candidate) => candidate.id === edit.runId);
  const spec = element ? readDuctRunSpec(element) : null;
  if (!element || !spec) return refuse('The run is no longer in the drawing.');
  if (spec.locked) return refuse('The run is locked.');
  const start = spec.start;
  if (edit.vcd !== undefined && (start.kind === 'tap' || start.kind === 'split-branch' || start.kind === 'spigot')) {
    const changed = new Map([[element.id, ductRunElementWithSpec(element, { ...spec, start: { ...start, vcd: edit.vcd } })]]);
    return { updates: settle(scene, changed, settings), notes: [], action: edit.vcd ? 'Volume damper added' : 'Volume damper removed' };
  }
  if (edit.connector !== undefined && start.kind === 'unit-port') {
    const changed = new Map([[element.id, ductRunElementWithSpec(element, { ...spec, start: { ...start, connector: edit.connector } })]]);
    return { updates: settle(scene, changed, settings), notes: [], action: edit.connector ? 'Flexible connector added' : 'Flexible connector removed' };
  }
  return refuse('This start has no such accessory.');
}

function editInsulation(scene: readonly HvacElement[], settings: DuctDesignSettings, edit: Extract<DuctSegmentEdit, { kind: 'insulation' }>): DuctSegmentEditResult {
  const element = scene.find((candidate) => candidate.id === edit.runId);
  const spec = element ? readDuctRunSpec(element) : null;
  if (!element || !spec) return refuse('The run is no longer in the drawing.');
  if (spec.locked) return refuse('The run is locked.');
  if (spec.construction === 'pid') return refuse('A pre-insulated duct has its insulation in it.');
  const changed = new Map([[element.id, ductRunElementWithSpec(element, insulatedSpec(spec, edit.thicknessMm))]]);
  return { updates: settleInPlace(scene, changed, settings), notes: [], action: edit.thicknessMm > 0 ? 'Insulate duct' : 'Remove duct insulation' };
}

function editSplit(scene: readonly HvacElement[], settings: DuctDesignSettings, edit: Extract<DuctSegmentEdit, { kind: 'split' }>): DuctSegmentEditResult {
  const element = scene.find((candidate) => candidate.id === edit.runId);
  const spec = element ? readDuctRunSpec(element) : null;
  if (!element || !spec) return refuse('The run is no longer in the drawing.');
  if (spec.end.kind !== 'split') return refuse('The run does not end in a split.');
  if (spec.locked) return refuse('The run is locked.');
  const round = isRoundLeg(spec.legs[spec.legs.length - 1]);
  if ((edit.style === 'wye') !== round) return refuse(round ? 'A round run splits by a wye.' : 'A wye splits a round run.');
  const angle: DuctSplitAngle = edit.style === 'y' ? edit.angleDeg ?? 90 : 90;
  let end: DuctRunSpec['end'];
  if (edit.style === 'y' && angle === 90) {
    // A smooth Y: its throats at the r/W it has, else the project's proportions; no splitter (its heels meet at the crotch).
    const kept = isSmoothYEnd(spec.end) && spec.end.throatRatio !== undefined ? spec.end.throatRatio : undefined;
    end = splitEnd('y', 90, null, false, smoothYThroatRatio(kept, settings.elbowCentrelineRatio));
  } else {
    // A Y junction divides the flow: it keeps its splitter, or takes the outlets' airflow ratio.
    const outletSpecs = ductBranchesOf(element.id, scene).filter((branch) => branch.start.kind === 'split-branch').map((branch) => branch.spec);
    const share = edit.style !== 'y' ? null
      : spec.end.style === 'y' && spec.end.share !== undefined ? spec.end.share : splitShareFor(scene, settings, element.id, outletSpecs);
    end = splitEnd(edit.style, angle, share);
  }
  const changed = new Map<string, HvacElement>([[element.id, ductRunElementWithSpec(element, { ...spec, end })]]);
  const notes: string[] = [];
  // Outlets that now leave at another angle (a Y junction's 45° and a Y split's 90°) turn with it, keeping their ends.
  const turned = reaimTurningBranches(scene, settings, element.id, changed, notes);
  if (turned) return refuse(`${turned}.`);
  return { updates: settle(scene, changed, settings, notes), notes, action: `Duct split: ${splitTitle(edit.style, angle)}` };
}

/**
 * A Y's splitter for a run's outlets: their airflow ratio on the system, else
 * their first sections' areas (the +1 side's share; even without either).
 */
function splitShareFor(scene: readonly HvacElement[], settings: DuctDesignSettings, runId: string, outlets: readonly DuctRunSpec[]): number {
  const airflow = splitAirflowShare(scene, settings, runId);
  if (airflow !== null) return airflow;
  const area = (side: 1 | -1) => outlets.reduce((sum, outlet) => (outlet.start.kind === 'split-branch' && outlet.start.side === side
    ? sum + outlet.legs[0]!.widthMm * outlet.legs[0]!.heightMm : sum), 0);
  const total = area(1) + area(-1);
  return area(1) > 0 && area(-1) > 0 ? area(1) / total : 0.5;
}

/** A Y's splitter for a run's split outlets as drawn: their airflow ratio, else their first sections' areas. */
export function outletSplitShare(scene: readonly HvacElement[], settings: DuctDesignSettings, runId: string): number {
  const outlets = ductBranchesOf(runId, scene).filter((branch) => branch.start.kind === 'split-branch').map((branch) => branch.spec);
  return splitShareFor(scene, settings, runId, outlets);
}

/** A divided-flow Y's splitter moved: each leg its share of the run, its outlet's run following (its end kept). */
function editSplitShare(scene: readonly HvacElement[], settings: DuctDesignSettings, edit: Extract<DuctSegmentEdit, { kind: 'split-share' }>): DuctSegmentEditResult {
  const element = scene.find((candidate) => candidate.id === edit.runId);
  const spec = element ? readDuctRunSpec(element) : null;
  if (!element || !spec) return refuse('The run is no longer in the drawing.');
  if (spec.end.kind !== 'split' || spec.end.style !== 'y') return refuse('The run does not end in a Y.');
  if (spec.locked) return refuse('The run is locked.');
  const end = splitEnd('y', splitAngleOf(spec.end), edit.share);
  if (spec.end.share !== undefined && Math.abs(spec.end.share - end.share!) < 0.0005) return refuse('The splitter is there already.');
  const last = spec.legs[spec.legs.length - 1]!;
  const legs = ([1, -1] as const).map((side) => dividedFlowLegWidthMm(last.widthMm, end.share!, side));
  if (Math.min(...legs) < DIVIDED_FLOW_MIN_LEG_MM) {
    return refuse(`A leg of the Y would be ${Math.min(...legs)} mm wide, under ${DIVIDED_FLOW_MIN_LEG_MM} mm: split here with a bullhead tee, or widen the run.`);
  }
  const percent = (value: number) => Math.round(value * 100);
  const notes = [`the splitter at ${percent(end.share!)} / ${percent(1 - end.share!)} %: legs ${legs[0]} and ${legs[1]} mm, each tapering to its outlet; the outlets' runs follow`];
  const changed = new Map([[element.id, ductRunElementWithSpec(element, { ...spec, end })]]);
  return { updates: settle(scene, changed, settings, notes), notes, action: 'Y splitter at the airflow ratio' };
}

/** A smooth Y's inner radius: its throats at r/W of each outlet's width, its heels R = r + W; the outlets' runs follow. */
function editSplitThroat(scene: readonly HvacElement[], settings: DuctDesignSettings, edit: Extract<DuctSegmentEdit, { kind: 'split-throat' }>): DuctSegmentEditResult {
  const element = scene.find((candidate) => candidate.id === edit.runId);
  const spec = element ? readDuctRunSpec(element) : null;
  if (!element || !spec) return refuse('The run is no longer in the drawing.');
  if (!isSmoothYEnd(spec.end)) return refuse('The run does not end in a smooth Y.');
  if (spec.locked) return refuse('The run is locked.');
  const end = splitEnd('y', 90, null, false, edit.throatRatio);
  const now = spec.end.throatRatio;
  if (now !== undefined && Math.abs(now - end.throatRatio!) < 0.005) return refuse('The Y is at that radius already.');
  const outlets = ductBranchesOf(element.id, scene).filter((branch) => branch.start.kind === 'split-branch')
    .sort((a, b) => (b.start.kind === 'split-branch' ? b.start.side : 0) - (a.start.kind === 'split-branch' ? a.start.side : 0));
  const inner = outlets.map((outlet) => Math.round(end.throatRatio! * outlet.spec.legs[0]!.widthMm));
  const notes = [`The inner bends at r/W ${formatThroatRatio(end.throatRatio!)}${inner.length ? ` (${inner.join(' + ')} mm)` : ''}, the outer bends R = r + W; the outlets' runs follow`];
  const changed = new Map([[element.id, ductRunElementWithSpec(element, { ...spec, end })]]);
  return { updates: settle(scene, changed, settings, notes), notes, action: `Smooth Y: inner radius r/W ${formatThroatRatio(end.throatRatio!)}` };
}

function editFireDamper(scene: readonly HvacElement[], settings: DuctDesignSettings, edit: Extract<DuctSegmentEdit, { kind: 'fire-damper' }>): DuctSegmentEditResult {
  const element = scene.find((candidate) => candidate.id === edit.runId);
  const spec = element ? readDuctRunSpec(element) : null;
  if (!element || !spec) return refuse('The run is no longer in the drawing.');
  const { penetrations: _previous, ...rest } = spec;
  const overrides = { ...(spec.penetrations ?? {}) };
  if (edit.fireDamper === null || edit.fireDamper === edit.byPolicy) delete overrides[edit.key];
  else overrides[edit.key] = { fireDamper: edit.fireDamper };
  const next: DuctRunSpec = Object.keys(overrides).length ? { ...rest, penetrations: overrides } : rest;
  const changed = new Map([[element.id, ductRunElementWithSpec(element, next)]]);
  const on = edit.fireDamper ?? edit.byPolicy;
  return { updates: settle(scene, changed, settings), notes: [], action: on ? 'Fire damper in the wall' : 'No fire damper in the wall' };
}

function editEnd(scene: readonly HvacElement[], settings: DuctDesignSettings, edit: Extract<DuctSegmentEdit, { kind: 'end' }>): DuctSegmentEditResult {
  const element = scene.find((candidate) => candidate.id === edit.runId);
  const spec = element ? readDuctRunSpec(element) : null;
  if (!element || !spec) return refuse('The run is no longer in the drawing.');
  if (spec.end.kind !== 'end-cap' && spec.end.kind !== 'open') return refuse('The run ends on a fitting or a terminal.');
  const changed = new Map([[element.id, ductRunElementWithSpec(element, { ...spec, end: { kind: edit.end } })]]);
  return { updates: settle(scene, changed, settings), notes: [], action: edit.end === 'open' ? 'Duct end left open' : 'Duct end capped' };
}

const unitOf = (a: Point2D): Point2D => {
  const size = Math.hypot(a.x, a.y) || 1;
  return { x: a.x / size, y: a.y / size };
};
const add2 = (a: Point2D, b: Point2D, k = 1): Point2D => ({ x: a.x + b.x * k, y: a.y + b.y * k });
const sub2 = (a: Point2D, b: Point2D): Point2D => ({ x: a.x - b.x, y: a.y - b.y });
const at = (point: Point2D, z: number): DuctPoint3 => ({ x: point.x, y: point.y, z });

/**
 * A runout made rigid or flexible. Rigid: spiral duct at the spigot's
 * diameter, arriving level, square to the spigot and on its axis
 * (withRigidRunout). Flexible: the rigid route kept to where the runout
 * leaves it (withFlexRunout).
 */
function editRunout(scene: readonly HvacElement[], settings: DuctDesignSettings, edit: Extract<DuctSegmentEdit, { kind: 'runout' }>): DuctSegmentEditResult {
  const element = scene.find((candidate) => candidate.id === edit.runId);
  const spec = element ? readDuctRunSpec(element) : null;
  if (!element || !spec) return refuse('The run is no longer in the drawing.');
  if (spec.end.kind !== 'terminal') return refuse('The run does not end on an air terminal.');
  if (spec.locked) return refuse('The run is locked.');
  const end = spec.end;
  if (end.flex === edit.flex) return refuse(edit.flex ? 'The runout is flexible already.' : 'The runout is rigid already.');
  const port = findTerminalPort(scene, end.terminalId, end.portId);
  if (!port) return refuse('Its terminal is missing.');
  const neck = port.diameterMm ?? spec.legs[spec.legs.length - 1]!.diameterMm ?? 200;
  let next: DuctRunSpec;
  if (edit.flex) {
    next = withFlexRunout(spec, end, neck, settings, { scene, runId: element.id });
  } else {
    const rigid = withRigidRunout(scene, settings, element.id, spec, end, port, neck);
    if (typeof rigid === 'string') return refuse(`No rigid runout here: ${rigid}.`);
    next = rigid;
  }
  const changed = new Map([[element.id, ductRunElementWithSpec(element, next)]]);
  const notes = edit.flex
    ? [`flexible duct from ${next.path.length >= 3 ? 'the rigid duct' : 'its take-off'} to the spigot`]
    : [`a rigid Ø${Math.round(neck)} runout, arriving square on the spigot's axis${next.path.some((point, index) => index > 0 && Math.abs(point.z - next.path[index - 1]!.z) > 1) ? ', dropping to its height' : ''}`];
  return { updates: settle(scene, changed, settings, notes), notes, action: edit.flex ? 'Flexible runout' : 'Rigid runout' };
}

/**
 * Another face or neck for the terminal a run ends on: its box resized about
 * its centre, its tag following its type, and the runs on its spigot
 * following it — the runout (its legs at the old neck, back from the spigot)
 * takes the new neck, a flexible one re-curves, a rigid one is re-made onto
 * the new spigot. A collar moved off the top of a square box goes on the side
 * its runout reaches without a rule it did not break before (its own side
 * first, then those facing the duct), where the optimiser may turn spigots.
 */
function editTerminal(scene: readonly HvacElement[], settings: DuctDesignSettings, edit: Extract<DuctSegmentEdit, { kind: 'terminal' }>): DuctSegmentEditResult {
  const element = scene.find((candidate) => candidate.id === edit.terminalId);
  const spec = element ? readDuctTerminalSpec(element) : null;
  if (!element || !spec) return refuse('The terminal is no longer in the drawing.');
  const kind = edit.face ?? spec.kind;
  // (Another face: its neck within what that face takes.)
  const neck = edit.neckMm ?? (kind === spec.kind ? spec.neckDiameterMm : neckForFaceMm(kind, spec.neckDiameterMm, keptFaceLengthMm(spec, kind)));
  const airflow = edit.airflowM3h !== undefined ? (edit.airflowM3h !== null && edit.airflowM3h > 0 ? Math.round(edit.airflowM3h) : null) : spec.designAirflowM3h ?? null;
  const entry = edit.spigotEntry ?? spec.spigotEntry ?? 'side';
  const entryChanged = entry !== (spec.spigotEntry ?? 'side');
  if (kind === spec.kind && neck === spec.neckDiameterMm && !entryChanged) {
    // Its design airflow alone: the system's figures and sizing read it; nothing moves.
    if (airflow === (spec.designAirflowM3h ?? null)) return refuse('It is that already.');
    const updated: HvacElement = { ...element, properties: { ...element.properties, terminal: { ...spec, designAirflowM3h: airflow } } };
    return {
      updates: [updated], notes: [airflow ? `its design airflow ${airflow} m³/h` : 'an equal share of the system airflow'],
      action: `Terminal ${element.label}: ${airflow ? `${airflow} m³/h` : 'airflow shared'}`,
    };
  }
  const shaped = typicalTerminalSpec(kind, neck, {
    service: spec.service, mount: spec.mount, filter: spec.service === 'return' ? spec.filter ?? null : null,
    ...(spec.slots !== undefined ? { slots: spec.slots } : {}),
    ...(keptFaceLengthMm(spec, kind) !== undefined ? { lengthMm: keptFaceLengthMm(spec, kind) } : {}),
  });
  const oldTag = terminalTypeTag(spec);
  const centre = { x: element.position.x + element.width / 2, y: element.position.y + element.depth / 2 };
  const oldNeck = roundLeg(spec.neckDiameterMm);
  const runsOn = scene.filter((run) => {
    const runSpec = readDuctRunSpec(run);
    return runSpec?.end.kind === 'terminal' && runSpec.end.terminalId === element.id;
  });
  /** The terminal reshaped with its spigot on `spigotSide`, and the runs on it following its spigot. */
  const build = (spigotSide: DuctTerminalSpigotSide) => {
    const reshaped = { ...shaped, spigotSide, designAirflowM3h: airflow, ...(entry === 'top' ? { spigotEntry: 'top' as const } : {}) };
    const retag = TERMINAL_TAG_PATTERN.exec(element.label.trim())?.[1] === oldTag && terminalTypeTag(reshaped) !== oldTag;
    const envelope = terminalEnvelope(reshaped);
    const moved: HvacElement = {
      ...element,
      position: { x: centre.x - envelope.widthMm / 2, y: centre.y - envelope.depthMm / 2 },
      width: envelope.widthMm, depth: envelope.depthMm, height: envelope.heightMm,
      label: retag ? nextTerminalTag(scene, reshaped) : element.label,
      properties: { ...element.properties, terminal: reshaped },
    };
    const after = scene.map((candidate) => (candidate.id === element.id ? moved : candidate));
    const port = findTerminalPort(after, element.id);
    const changed = new Map<string, HvacElement>([[moved.id, moved]]);
    const runoutNotes: string[] = [];
    for (const run of runsOn) {
      const runSpec = readDuctRunSpec(run)!;
      if (!port || runSpec.end.kind !== 'terminal') continue;
      const legs = [...runSpec.legs];
      if (neck !== spec.neckDiameterMm) {
        for (let index = legs.length - 1; index >= 0 && sameSectionSize(legs[index]!, oldNeck); index -= 1) legs[index] = roundLeg(neck);
      }
      let next: DuctRunSpec = { ...runSpec, legs, path: [...runSpec.path.slice(0, -1), { x: port.lip.x, y: port.lip.y, z: port.lip.z - neck / 2 }] };
      if (!runSpec.end.flex) {
        const rigid = withRigidRunout(after, settings, run.id, withFlexRunout(next, runSpec.end, neck, settings), runSpec.end, port, neck);
        if (typeof rigid === 'string') runoutNotes.push(`its rigid runout no longer meets the spigot: ${rigid}`);
        else next = rigid;
      }
      changed.set(run.id, ductRunElementWithSpec(run, next));
    }
    return { reshaped, retag, envelope, moved, port, changed, runoutNotes };
  };
  let built = build(spec.spigotSide);
  let sideChosen = false;
  // The rules each run on it broke before (it may go on breaking those).
  const baselines = new Map(runsOn.map((run) => [run.id, getDuctRunPlan(run, scene, settings)]));
  /** The first rule a run on it breaks with `candidate` that it did not break before, or null. */
  const newlyBroken = (candidate: ReturnType<typeof build>) => {
    const trial = scene.map((other) => candidate.changed.get(other.id) ?? other);
    for (const run of runsOn) {
      const next = readDuctRunSpec(candidate.changed.get(run.id) ?? run);
      if (!next) continue;
      const before = errorCodes(baselines.get(run.id) ?? null);
      const issues = planDuctRunSpec(run.id, next, { settings, scene: trial }).issues.filter((issue) => issue.severity === 'error');
      const counts = new Map<string, number>();
      for (const issue of issues) {
        counts.set(issue.code, (counts.get(issue.code) ?? 0) + 1);
        if (counts.get(issue.code)! > (before.get(issue.code) ?? 0)) return issue;
      }
    }
    return null;
  };
  const clean = (candidate: ReturnType<typeof build>) => newlyBroken(candidate) === null;
  if (entryChanged && entry === 'side' && settings.autoChooseSpigotSide && SQUARE_BOX_TERMINAL_KINDS.has(kind)
    && Math.abs(built.reshaped.plenumWidthMm - built.reshaped.plenumDepthMm) <= 1 && runsOn.length > 0) {
    // Off the top: the side its runout reaches without a rule it did not break before — its own first, then those facing the duct.
    if (!clean(built)) {
      const feed = readDuctRunSpec(runsOn[0]!)!;
      const from = feed.path[Math.max(0, feed.path.length - 2)]!;
      const others = (['back', 'front', 'left', 'right'] as const).filter((side) => side !== spec.spigotSide).map((side) => {
        const candidate = build(side);
        const facing = candidate.port ? dot(candidate.port.normal, unitOf(sub2(from, candidate.port.lip))) : -Infinity;
        return { candidate, facing };
      }).sort((a, b) => b.facing - a.facing);
      const found = others.find(({ candidate }) => clean(candidate));
      if (found) {
        built = found.candidate;
        sideChosen = true;
      }
    }
  }
  const { reshaped, retag, envelope, moved, changed } = built;
  const notes = [...built.runoutNotes];
  if (kind !== spec.kind) notes.unshift(`a ${terminalLabel(reshaped).toLowerCase()} (${envelope.widthMm} × ${envelope.depthMm}), on its centre; its runout follows the spigot`);
  if (neck !== spec.neckDiameterMm) notes.unshift(`its runout becomes Ø${neck}`);
  if (entryChanged) {
    notes.unshift(entry === 'top' ? 'its collar on the box\'s top: its runout comes down into it'
      : `its collar on the box's ${reshaped.spigotSide} side${sideChosen ? ', the side its runout reaches best' : ''}: its runout comes in square to it`);
  }
  if (retag) notes.push(`it is tagged ${moved.label}`);
  // What the change breaks that the run did not break before: said with it (the planner marks it too).
  const broken = runsOn.length ? newlyBroken(built) : null;
  if (broken) notes.push(`its runout now breaks a rule: ${broken.message}`);
  const what = kind !== spec.kind ? terminalLabel(reshaped).toLowerCase() : neck !== spec.neckDiameterMm ? `neck Ø${neck}` : entry === 'top' ? 'collar on top' : 'collar on its side';
  return { updates: settle(scene, changed, settings, notes), notes, action: `Terminal ${element.label}: ${what}` };
}

/**
 * A terminal given another catalogue neck (face, service, filter and spigot
 * side kept), its runout following: what constant-friction sizing does when a
 * terminal's airflow needs a larger neck. Pure; refused when it is that already.
 */
export function terminalNeckChange(scene: readonly HvacElement[], settings: DuctDesignSettings, terminalId: string, neckMm: number): DuctSegmentEditResult {
  return editTerminal(scene, settings, { kind: 'terminal', terminalId, neckMm });
}

export const INLINE_TITLES: Record<DuctInlineKind, string> = { damper: 'Volume damper', 'access-door': 'Access door', attenuator: 'Sound attenuator' };

/** Where along its leg (mm from the leg's start) each of a run's legs starts along the run. */
function legStarts(spec: DuctRunSpec): number[] {
  const legs = ductLegs(spec);
  return legs.map((_, index) => legs.slice(0, index).reduce((total, leg) => total + leg.lengthMm, 0));
}

const INLINE_CLASH = 'DU_INLINE_CLASH';

/** Spots tried along a straight stretch for an accessory: this far apart at most (mm), and no more than this many per stretch. */
const PLACE_STEP_MM = 50;
const PLACE_MAX_STEPS = 60;

/**
 * The clear spot for an accessory nearest the station asked for: the planner's
 * own rule (on the leg's straight, clear of fittings, take-offs, walls and the
 * other accessories), tried at that station and then along the leg's straight
 * stretches (adjoining sections as one), nearest first; null when none is
 * clear.
 */
export function placeInlineAccessory(
  scene: readonly HvacElement[], settings: DuctDesignSettings, runId: string, spec: DuctRunSpec, accessory: DuctInlineAccessory,
): DuctInlineAccessory | null {
  const section = spec.legs[accessory.legIndex];
  if (!section) return null;
  const half = inlineAccessoryLengthMm(accessory, section, settings) / 2;
  const clashes = (candidate: DuctRunSpec) => planDuctRunSpec(runId, candidate, { settings, scene }).issues.filter((issue) => issue.code === INLINE_CLASH).length;
  const baseline = clashes(spec);
  const withItem = (stationMm: number): DuctRunSpec => ({ ...spec, inline: [...(spec.inline ?? []), { ...accessory, stationMm }] });
  // Candidate centres: as asked; then along each straight stretch of the leg (its sections end to end), every step or so.
  const start = legStarts(spec)[accessory.legIndex] ?? 0;
  const plan = planDuctRunSpec(runId, spec, { settings, scene });
  const stretches: Array<{ from: number; to: number }> = [];
  for (const piece of plan.pieces.filter((candidate) => candidate.legIndex === accessory.legIndex && candidate.kind === 'straight')) {
    const last = stretches[stretches.length - 1];
    if (last && Math.abs(piece.stationStartMm - start - last.to) < 0.5) last.to = piece.stationEndMm - start;
    else stretches.push({ from: piece.stationStartMm - start, to: piece.stationEndMm - start });
  }
  const candidates = [accessory.stationMm];
  for (const stretch of stretches) {
    const from = stretch.from + half + 20;
    const to = stretch.to - half - 20;
    if (to < from) continue;
    const step = Math.max(PLACE_STEP_MM, (to - from) / PLACE_MAX_STEPS);
    candidates.push(Math.min(Math.max(accessory.stationMm, from), to), to);
    for (let at = from; at < to; at += step) candidates.push(at);
  }
  const seen = new Set<number>();
  const ordered = candidates.map((value) => Math.round(value)).filter((value) => value >= half && !seen.has(value) && seen.add(value))
    .sort((a, b) => Math.abs(a - accessory.stationMm) - Math.abs(b - accessory.stationMm));
  for (const stationMm of ordered) {
    if (clashes(withItem(stationMm)) <= baseline) return { ...accessory, stationMm };
  }
  return null;
}

function editInline(
  scene: readonly HvacElement[],
  settings: DuctDesignSettings,
  edit: Extract<DuctSegmentEdit, { kind: 'inline-add' | 'inline-remove' | 'inline-length' }>,
): DuctSegmentEditResult {
  const element = scene.find((candidate) => candidate.id === edit.runId);
  const spec = element ? readDuctRunSpec(element) : null;
  if (!element || !spec) return refuse('The run is no longer in the drawing.');
  if (spec.legacy) return refuse('An old straight duct stub: redraw it as a duct run to add accessories to it.');
  if (spec.locked) return refuse('The run is locked: unlock it to change its accessories.');
  let inline = [...(spec.inline ?? [])];
  const notes: string[] = [];
  let action: string;
  if (edit.kind === 'inline-add') {
    const id = nextInlineId(spec.inline);
    let placed = placeInlineAccessory(scene, settings, element.id, spec, { ...edit.accessory, id });
    // An attenuator too long for any clear straight here: the longest shorter catalogue length that fits.
    if (!placed && edit.accessory.kind === 'attenuator') {
      const asked = edit.accessory.lengthMm ?? 900;
      for (const lengthMm of [...DUCT_ATTENUATOR_LENGTHS_MM].filter((length) => length < asked).sort((a, b) => b - a)) {
        placed = placeInlineAccessory(scene, settings, element.id, spec, { ...edit.accessory, id, lengthMm });
        if (placed) {
          notes.push(`a ${lengthMm} mm attenuator: the ${asked} mm one finds no clear straight here`);
          break;
        }
      }
    }
    if (!placed) return refuse(`No clear straight on this leg takes ${edit.accessory.kind === 'access-door' ? 'an' : 'a'} ${INLINE_TITLES[edit.accessory.kind].toLowerCase()} (fittings, take-offs or walls are in the way).`);
    if (Math.abs(placed.stationMm - edit.accessory.stationMm) > 1) notes.push(`placed ${Math.round(Math.abs(placed.stationMm - edit.accessory.stationMm))} mm ${placed.stationMm > edit.accessory.stationMm ? 'on' : 'back'}, clear of the fittings and take-offs`);
    inline.push(placed);
    action = `${INLINE_TITLES[placed.kind]} added`;
  } else {
    const item = inline.find((candidate) => candidate.id === edit.id);
    if (!item) return refuse('The accessory is no longer on the run.');
    if (edit.kind === 'inline-remove') {
      inline = inline.filter((candidate) => candidate.id !== edit.id);
      action = `${INLINE_TITLES[item.kind]} removed`;
    } else {
      if (item.kind !== 'attenuator') return refuse('Only a sound attenuator comes in lengths.');
      // Its new length, at the clear spot nearest where it is (a longer one may need to move off a fitting or take-off).
      const others: DuctRunSpec = { ...spec, inline: inline.filter((candidate) => candidate.id !== edit.id) };
      const placed = placeInlineAccessory(scene, settings, element.id, others, { ...item, lengthMm: edit.lengthMm });
      if (!placed) return refuse(`No clear straight on this leg takes a ${edit.lengthMm} mm attenuator (fittings, take-offs or walls are in the way).`);
      if (Math.abs(placed.stationMm - item.stationMm) > 1) notes.push(`moved ${Math.round(Math.abs(placed.stationMm - item.stationMm))} mm ${placed.stationMm > item.stationMm ? 'on' : 'back'}, clear of the fittings and take-offs`);
      inline = inline.map((candidate) => (candidate.id === edit.id ? placed : candidate));
      action = `Sound attenuator ${edit.lengthMm} mm`;
    }
  }
  const { inline: _previous, ...rest } = spec;
  const changed = new Map([[element.id, ductRunElementWithSpec(element, inline.length ? { ...rest, inline } : rest)]]);
  return { updates: settle(scene, changed, settings, notes), notes, action };
}

/** An accessory moved along its leg, or a door of the designer's size; the planner says if it no longer fits. */
function editInlineValue(scene: readonly HvacElement[], settings: DuctDesignSettings, edit: Extract<DuctSegmentEdit, { kind: 'inline-move' | 'inline-door' }>): DuctSegmentEditResult {
  const element = scene.find((candidate) => candidate.id === edit.runId);
  const spec = element ? readDuctRunSpec(element) : null;
  if (!element || !spec) return refuse('The run is no longer in the drawing.');
  if (spec.locked) return refuse('The run is locked: unlock it to change its accessories.');
  const item = spec.inline?.find((candidate) => candidate.id === edit.id);
  if (!item) return refuse('The accessory is no longer on the run.');
  const legLength = ductLegs(spec)[item.legIndex]?.lengthMm ?? 0;
  let next: DuctInlineAccessory;
  let action: string;
  const notes: string[] = [];
  if (edit.kind === 'inline-move') {
    const asked = Math.round(Math.max(0, Math.min(legLength, edit.stationMm)));
    if (Math.abs(asked - item.stationMm) < 0.5) return refuse('It is there already.');
    // The clear spot nearest the one asked (a fitting, a take-off or a wall may be in the way): an accessory on a clash is
    // not laid. Dragged, it goes exactly where asked (the planner then says what it would overlap).
    const others: DuctRunSpec = { ...spec, inline: (spec.inline ?? []).filter((candidate) => candidate.id !== edit.id) };
    // (A door moved takes its own length again: what its section took up was beside where it was.)
    const { lengthMm: _takenUp, ...own } = item;
    const moved: DuctInlineAccessory = { ...(item.kind === 'access-door' ? own : item), stationMm: asked };
    const placed = edit.exact ? moved : placeInlineAccessory(scene, settings, element.id, others, moved);
    if (!placed) return refuse(`No clear straight on this leg takes the ${INLINE_TITLES[item.kind].toLowerCase()} there (fittings, take-offs or walls are in the way).`);
    if (Math.abs(placed.stationMm - item.stationMm) < 0.5) return refuse('It cannot go further that way: it sits as close to the fittings and take-offs as it can.');
    if (Math.abs(placed.stationMm - asked) > 1) notes.push(`placed ${Math.round(Math.abs(placed.stationMm - asked))} mm ${placed.stationMm > asked ? 'on' : 'back'} from there, clear of the fittings and take-offs`);
    next = placed;
    action = `${INLINE_TITLES[item.kind]} moved to ${Math.round(placed.stationMm)} mm along leg ${item.legIndex + 1}`;
  } else {
    if (item.kind !== 'access-door') return refuse('Only an access door has a door size.');
    const doorMm = Math.round(Math.max(100, Math.min(600, edit.doorMm)) / 10) * 10;
    const section = spec.legs[item.legIndex];
    if (doorMm === (section ? accessDoorFor(section, item.doorMm).sizeMm : item.doorMm)) return refuse('It is that size already.');
    next = { ...item, doorMm };
    action = `Access door ${doorMm}×${doorMm}`;
  }
  const inline = (spec.inline ?? []).map((candidate) => (candidate.id === edit.id ? next : candidate));
  const changed = new Map([[element.id, ductRunElementWithSpec(element, { ...spec, inline })]]);
  return { updates: settle(scene, changed, settings, notes), notes, action };
}

/**
 * A runout branch laid again for its take-off's new place, where sliding its
 * stub would bend its flexible runout too tight: a stub off the take-off (its
 * collar and damper, then room for an elbow), an elbow turning along the main
 * toward the terminal, a straight, and the flexible runout into the spigot
 * (the rigid duct carrying the air most of the way). The shortest the planner
 * finds no new error in, its runout within the project's maximum; null when
 * none (or when the branch has accessories or branches of its own).
 */
function reformRunout(scene: readonly HvacElement[], settings: DuctDesignSettings, element: HvacElement, spec: DuctRunSpec, baseline: Map<string, number>): DuctRunSpec | null {
  const start = spec.start;
  if (start.kind !== 'tap' || spec.end.kind !== 'terminal' || !spec.end.flex || spec.inline?.length) return null;
  if (ductBranchesOf(element.id, scene).length) return null;
  const parent = ductParentOf(spec, scene);
  const parentSpec = parent ? readDuctRunSpec(parent) : null;
  const main = parentSpec ? ductLegs(parentSpec)[start.legIndex] : undefined;
  const anchor = parentSpec ? branchAnchor(parentSpec, spec, settings) : null;
  if (!parentSpec || !main || !anchor || main.vertical) return null;
  const lip = spec.path[spec.path.length - 1]!;
  const rigid = spec.legs[0]!;
  const flex = spec.legs[spec.legs.length - 1]!;
  const out = anchor.direction;
  const offset = sub2(lip, anchor.point);
  const along = dot(offset, main.direction);
  const toward = along >= 0 ? main.direction : { x: -main.direction.x, y: -main.direction.y };
  const reach = Math.abs(along);
  const width = rigid.diameterMm ?? rigid.widthMm;
  // A 90° elbow takes R (1.5 W) of each leg, plus its neck.
  const elbow = 1.5 * width + settings.elbowNeckMm;
  const collar = startCollarMm(start, spec.legs[0], settings) + (start.vcd ? settings.vcdLengthMm : 0);
  const level = (point: Point2D): DuctPoint3 => ({ x: point.x, y: point.y, z: anchor.z });
  const candidates: Array<{ spec: DuctRunSpec; length: number }> = [];
  for (const stub of [collar + elbow + 50, collar + elbow + 200]) {
    const corner = add2(anchor.point, out, stub);
    // The straight along the main ends this far short of the terminal (the runout takes the rest).
    for (const short of [400, 300, 500, 600, 200, 800, 1000]) {
      const run = reach - short;
      if (run < elbow + 100) continue;
      const end = add2(corner, toward, run);
      candidates.push({
        spec: { ...spec, path: [level(anchor.point), level(corner), level(end), lip], legs: [rigid, rigid, flex], nodeOverrides: {} },
        length: stub + run + Math.hypot(lip.x - end.x, lip.y - end.y),
      });
    }
  }
  candidates.sort((a, b) => a.length - b.length);
  for (const candidate of candidates) {
    const plan = planDuctRunSpec(element.id, candidate.spec, { settings, scene });
    if (!noNewErrors(baseline, errorCodes(plan))) continue;
    const runout = plan.pieces.find((piece) => piece.kind === 'flex');
    if (runout && runout.lengthMm > settings.flexMaxLengthMm + 0.5) continue;
    return candidate.spec;
  }
  return null;
}

/**
 * A runout's terminal turned to meet it: where the slid branch's flexible
 * runout bends too tight into the spigot (or runs too long), a square or round
 * box's spigot turns to another side (the side facing the runout first), as
 * Auto duct chooses a spigot's side, the runout ending on it. The branch and
 * the turned terminal, or null when no side gives a run whose plan `accept`
 * takes (or the project keeps spigots where they are).
 */
function turnSpigotToRunout(
  scene: readonly HvacElement[], settings: DuctDesignSettings, element: HvacElement, spec: DuctRunSpec, accept: (plan: DuctFabricationPlan) => boolean,
): { spec: DuctRunSpec; terminal: HvacElement; side: string } | null {
  const end = spec.end;
  if (!settings.autoChooseSpigotSide || end.kind !== 'terminal' || !end.flex || spec.path.length < 3) return null;
  const terminal = scene.find((candidate) => candidate.id === end.terminalId);
  const terminalSpec = terminal ? readDuctTerminalSpec(terminal) : null;
  if (!terminal || !terminalSpec || !SQUARE_BOX_TERMINAL_KINDS.has(terminalSpec.kind) || Math.abs(terminalSpec.plenumWidthMm - terminalSpec.plenumDepthMm) > 1) return null;
  const rigidEnd = spec.path[spec.path.length - 2]!;
  const flex = spec.legs[spec.legs.length - 1]!;
  const raw = (terminal.properties.terminal ?? {}) as Record<string, unknown>;
  const sides = (['back', 'front', 'left', 'right'] as const).filter((side) => side !== terminalSpec.spigotSide).flatMap((side) => {
    const turned: HvacElement = { ...terminal, properties: { ...terminal.properties, terminal: { ...raw, spigotSide: side } } };
    const port = terminalSpigotPort(turned);
    if (!port) return [];
    const toward = unitOf(sub2(rigidEnd, port.lip));
    return [{ side, turned, port, facing: dot(port.normal, toward) }];
  }).sort((a, b) => b.facing - a.facing);
  for (const { side, turned, port } of sides) {
    const candidate: DuctRunSpec = { ...spec, path: [...spec.path.slice(0, -1), { x: port.lip.x, y: port.lip.y, z: port.lip.z - (flex.diameterMm ?? flex.heightMm) / 2 }] };
    const trial = scene.map((other) => (other.id === turned.id ? turned : other.id === element.id ? ductRunElementWithSpec(element, candidate) : other));
    if (accept(planDuctRunSpec(element.id, candidate, { settings, scene: trial }))) return { spec: candidate, terminal: turned, side };
  }
  return null;
}

/** A take-off moved along its main leg: the branch's first leg slides with it, its end staying on its terminal. */
function editTapStation(scene: readonly HvacElement[], settings: DuctDesignSettings, edit: Extract<DuctSegmentEdit, { kind: 'tap-station' }>): DuctSegmentEditResult {
  const element = scene.find((candidate) => candidate.id === edit.runId);
  const spec = element ? readDuctRunSpec(element) : null;
  if (!element || !spec) return refuse('The run is no longer in the drawing.');
  if (spec.start.kind !== 'tap') return refuse('This run does not start on a take-off.');
  if (spec.locked) return refuse('The run is locked: unlock it to move its take-off.');
  const parent = ductParentOf(spec, scene);
  const parentSpec = parent ? readDuctRunSpec(parent) : null;
  const leg = parentSpec ? ductLegs(parentSpec)[spec.start.legIndex] : undefined;
  if (!leg) return refuse('The run this branch was taken off is missing.');
  const stationMm = Math.round(Math.max(0, Math.min(leg.lengthMm, edit.stationMm)));
  const moved = stationMm - spec.start.stationMm;
  if (Math.abs(moved) < 0.5) return refuse('It is there already.');
  const restated: DuctRunSpec = { ...spec, start: { ...spec.start, stationMm } };
  const changed = new Map([[element.id, ductRunElementWithSpec(element, restated)]]);
  let notes = ['the branch slides with it, still ending where it did'];
  let updates = settle(scene, changed, settings, notes);
  // Where its slid stub would bend its runout too tight, or leave it longer than the project allows (where it was
  // not), its terminal's spigot turns to meet the runout, or the runout branch is laid again: a new elbow turns it
  // toward its terminal and the flexible runout re-curves into the spigot.
  const slid = updates.find((candidate) => candidate.id === element.id);
  const before = getDuctRunPlan(element, scene, settings);
  const baseline = errorCodes(before);
  const tooLong = (plan: DuctFabricationPlan | null) => Boolean(plan?.issues.some((issue) => issue.code === 'DU_FLEX_LENGTH'));
  const wasLong = tooLong(before);
  if (slid) {
    const replaced = new Map(updates.map((candidate) => [candidate.id, candidate]));
    const next = scene.map((candidate) => replaced.get(candidate.id) ?? candidate);
    const slidSpec = readDuctRunSpec(slid);
    const slidPlan = getDuctRunPlan(slid, next, settings);
    const broke = !noNewErrors(baseline, errorCodes(slidPlan));
    if (slidSpec && (broke || (!wasLong && tooLong(slidPlan)))) {
      // First its terminal's spigot turned to meet the runout (as Auto duct would choose it); else the branch laid again.
      // Either breaks nothing the run did not break before; where the slide broke a rule, a spigot turned onto a runout
      // longer than the maximum still does better than the slide.
      const clean = (plan: DuctFabricationPlan) => noNewErrors(baseline, errorCodes(plan)) && (wasLong || !tooLong(plan));
      let turned = turnSpigotToRunout(next, settings, slid, slidSpec, clean);
      const reformed = turned ? null : reformRunout(scene, settings, element, restated, baseline);
      if (!turned && !reformed && broke) turned = turnSpigotToRunout(next, settings, slid, slidSpec, (plan) => noNewErrors(baseline, errorCodes(plan)));
      if (turned) {
        notes = [`${turned.terminal.label || 'its terminal'}'s spigot turns to its ${turned.side} side to meet the runout`];
        updates = settle(scene, new Map([[element.id, ductRunElementWithSpec(element, turned.spec)], [turned.terminal.id, turned.terminal]]), settings, notes);
      } else if (reformed) {
        notes = ['its runout branch is laid again: a new elbow turns it toward its terminal, the flexible runout re-curving into the spigot'];
        updates = settle(scene, new Map([[element.id, ductRunElementWithSpec(element, reformed)]]), settings, notes);
      }
    }
  }
  return { updates, notes, action: `Take-off moved ${Math.round(Math.abs(moved))} mm ${moved > 0 ? 'on' : 'back'} along the main` };
}

/**
 * A flexible runout of the length asked: its start moves along the rigid
 * leg before it (that leg runs on or stops short), a few rounds against the
 * planner's own curve so the length comes out as asked; never closer to the
 * fitting the leg starts at than its joint needs.
 */
function editRunoutLength(scene: readonly HvacElement[], settings: DuctDesignSettings, edit: Extract<DuctSegmentEdit, { kind: 'runout-length' }>): DuctSegmentEditResult {
  const element = scene.find((candidate) => candidate.id === edit.runId);
  const spec = element ? readDuctRunSpec(element) : null;
  if (!element || !spec) return refuse('The run is no longer in the drawing.');
  if (spec.end.kind !== 'terminal' || !spec.end.flex) return refuse('The run does not end on a flexible runout.');
  if (spec.locked) return refuse('The run is locked.');
  const n = spec.path.length;
  if (n < 3) return refuse('The runout is flexible from its take-off: there is no rigid duct before it to run on or stop short.');
  const q = spec.path[n - 3]!;
  const p = spec.path[n - 2]!;
  if (Math.abs(p.z - q.z) > 1 || Math.hypot(p.x - q.x, p.y - q.y) < 1) return refuse('The rigid duct reaches the runout down a riser; move its end by hand.');
  const target = Math.max(300, Math.min(3000, edit.flexMm));
  const d = unitOf({ x: p.x - q.x, y: p.y - q.y });
  const lip = spec.path[n - 1]!;
  const now = Math.hypot(p.x - q.x, p.y - q.y);
  // The stub can be no shorter than its take-off's collar and damper (or than it is, which the planner already takes);
  // beyond a vertex, no shorter than an elbow's room. It runs on at most to 150 mm short of the spigot.
  const start = spec.start;
  const fittings = (start.kind === 'tap' ? startCollarMm(start, spec.legs[0], settings) : 0) + ('vcd' in start && start.vcd ? settings.vcdLengthMm : 0);
  const lo = Math.min(now, n - 3 === 0 ? fittings + 20 : 300);
  const hi = Math.max(lo, dot(sub2(lip, q), d) - 150);
  const lengthOf = (along: number) => {
    const plan = planDuctRunSpec(element.id, withStart(along), { settings, scene });
    return plan.pieces.find((piece) => piece.kind === 'flex')?.lengthMm ?? null;
  };
  function withStart(along: number): DuctRunSpec {
    return { ...spec!, path: [...spec!.path.slice(0, n - 2), at(add2(q, d, along), p.z), lip] };
  }
  // The runout shortens as the stub runs on: bisect for the length asked, within what the stub allows.
  const longest = lengthOf(lo);
  const shortest = lengthOf(hi);
  if (longest === null || shortest === null) return refuse('The runout cannot be made that length here.');
  const notes: string[] = [];
  let along: number;
  if (target >= longest) {
    along = lo;
    if (target - longest > 20) notes.push(`${Math.round(longest)} mm: as long as the rigid duct before it allows`);
  } else if (target <= shortest) {
    along = hi;
    if (shortest - target > 20) notes.push(`${Math.round(shortest)} mm: as short as the spigot allows`);
  } else {
    let a = lo;
    let b = hi;
    for (let round = 0; round < 16 && b - a > 1; round += 1) {
      const middle = (a + b) / 2;
      const length = lengthOf(middle) ?? target;
      if (length > target) a = middle;
      else b = middle;
    }
    along = (a + b) / 2;
  }
  const reached = lengthOf(along);
  if (Math.abs(along - now) < 0.5) return refuse('The runout is that length already, or cannot be made that length here.');
  const changed = new Map([[element.id, ductRunElementWithSpec(element, withStart(along))]]);
  return { updates: settle(scene, changed, settings, notes), notes, action: `Flexible runout ${Math.round(reached ?? target)} mm` };
}

/** The shortest a straight may be typed (mm): the planner says when its fittings need more. */
export const MIN_STRAIGHT_MM = 50;

/** The section a run starts from at a unit's collar (what its first transition starts from), else null. */
function collarSection(scene: readonly HvacElement[], spec: DuctRunSpec): DuctLeg | null {
  if (spec.start.kind !== 'unit-port') return null;
  const port = findAirPort(scene, spec.start.unitId, spec.start.portId);
  return port ? { widthMm: port.widthMm, heightMm: port.heightMm } : null;
}

/**
 * Where a transition can slide: it starts at vertex `node`, between the stretch
 * of the section before it (from vertex `lo`) and the stretch of the section
 * after it (to vertex `hi`), on one level straight (an elbow, a riser, a
 * change of section, the run's end and a flexible runout bound it). `atMm`:
 * how far from `lo` it starts now; `spanMm`: from `lo` to `hi`;
 * `boundedBelow`: it may not reach `lo` (a change of section is there, or the
 * take-off its run starts from).
 */
export interface DuctTransitionStretch {
  node: number;
  lo: number;
  hi: number;
  atMm: number;
  spanMm: number;
  boundedBelow: boolean;
  before: DuctLeg;
  after: DuctLeg;
}

export function transitionStretch(scene: readonly HvacElement[], spec: DuctRunSpec, node: number): DuctTransitionStretch | null {
  if (spec.legacy) return null;
  const legs = ductLegs(spec);
  const flexTail = spec.end.kind === 'terminal' && spec.end.flex && spec.path.length >= 2;
  const rigid = flexTail ? legs.length - 1 : legs.length;
  const leg = legs[node];
  if (!leg || node >= rigid || leg.vertical || leg.sloped) return null;
  const after = spec.legs[node]!;
  const before = node > 0 ? spec.legs[node - 1]! : collarSection(scene, spec);
  if (!before || sameSectionSize(before, after)) return null;
  // A leg on the same level straight: level, running the same way, at the same level.
  const level = (index: number) => {
    const other = legs[index];
    return Boolean(other) && index < rigid && !other!.vertical && !other!.sloped
      && dot(other!.direction, leg.direction) > 1 - 1e-6 && Math.abs(other!.start.z - leg.start.z) < 0.5;
  };
  let lo = node;
  while (lo > 0 && level(lo - 1) && sameSectionSize(spec.legs[lo - 1]!, before)) lo -= 1;
  let hi = node + 1;
  while (hi < rigid && level(hi) && sameSectionSize(spec.legs[hi]!, after)) hi += 1;
  let boundedBelow: boolean;
  if (lo > 0) {
    // Round an elbow: it may come up to the elbow when the duct round it is already the section before it.
    boundedBelow = level(lo - 1) || !sameSectionSize(spec.legs[lo - 1]!, before);
  } else {
    // At the run's start: up to the collar only off a unit's collar of the section before it (else that collar's own
    // transition, or the take-off sized on the first straight, is there).
    const collar = collarSection(scene, spec);
    boundedBelow = !(node === 0 || (collar && sameSectionSize(collar, before)));
  }
  const lengthOf = (from: number, to: number) => legs.slice(from, to).reduce((total, entry) => total + entry.lengthMm, 0);
  return { node, lo, hi, atMm: lengthOf(lo, node), spanMm: lengthOf(lo, hi), boundedBelow, before, after };
}

/** The scene with `changed` in place and every branch re-anchored keeping its end; take-offs stay where they are. */
function settleInPlace(scene: readonly HvacElement[], changed: Map<string, HvacElement>, settings: DuctDesignSettings): HvacElement[] {
  const withChanges = scene.map((element) => changed.get(element.id) ?? element);
  const followers = reanchorBranchesKeepingEnds(withChanges, changed, settings);
  const merged = new Map(changed);
  for (const follower of followers) merged.set(follower.id, follower);
  return [...merged.values()];
}

/**
 * A transition moved along its straight: the straight is laid again from `lo`
 * to `hi` with its one change of section at the new place (a vertex added
 * where it leaves an elbow or the collar, or dropped where it comes back to
 * one). Take-offs and accessories on the straight keep their places (their
 * leg and station restated), the vertices' fitting choices follow them, and
 * the transition's own taper goes with it.
 */
function editTransitionMove(scene: readonly HvacElement[], settings: DuctDesignSettings, edit: Extract<DuctSegmentEdit, { kind: 'transition-move' }>): DuctSegmentEditResult {
  const element = scene.find((candidate) => candidate.id === edit.runId);
  const spec = element ? readDuctRunSpec(element) : null;
  if (!element || !spec) return refuse('The run is no longer in the drawing.');
  if (spec.locked) return refuse('The run is locked: unlock it to move its transitions.');
  const stretch = transitionStretch(scene, spec, edit.node);
  if (!stretch) return refuse('Only a transition on a level straight slides along it.');
  const { lo, hi, node, before, after } = stretch;
  const asked = Math.round(edit.alongMm);
  if (!Number.isFinite(asked) || Math.abs(asked - stretch.atMm) < 0.5) return refuse('It is there already.');
  if (asked < (stretch.boundedBelow ? MIN_STRAIGHT_MM : 0)) {
    return refuse(stretch.boundedBelow ? 'It would run into the fitting before it on the straight.' : 'It cannot pass the elbow before it.');
  }
  if (asked > stretch.spanMm - MIN_STRAIGHT_MM) return refuse('It would run into the fitting after it on the straight (an elbow, a transition or the run\'s end).');
  const legs = ductLegs(spec);
  const from = spec.path[lo]!;
  const to = spec.path[hi]!;
  const direction = legs[node]!.direction;
  const inserted = asked > 0.5;
  const boundary: DuctPoint3 = {
    x: from.x + direction.x * asked, y: from.y + direction.y * asked,
    z: from.z + ((to.z - from.z) * asked) / Math.max(1, stretch.spanMm),
  };
  const path = [...spec.path.slice(0, lo + 1), ...(inserted ? [boundary] : []), ...spec.path.slice(hi)];
  const sections = [...spec.legs.slice(0, lo), ...(inserted ? [before, after] : [after]), ...spec.legs.slice(hi)];
  // Vertices after the straight move up or down by the change in its vertex count; the new change of section's.
  const shift = (inserted ? 3 : 2) - (hi - lo + 1);
  const boundaryVertex = inserted ? lo + 1 : lo;
  /** A place on the run (its leg, how far along it) restated on the straight as laid again. */
  const relocate = (legIndex: number, stationMm: number): { legIndex: number; stationMm: number } => {
    if (legIndex < lo) return { legIndex, stationMm };
    if (legIndex >= hi) return { legIndex: legIndex + shift, stationMm };
    const along = legs.slice(lo, legIndex).reduce((total, leg) => total + leg.lengthMm, 0) + stationMm;
    if (inserted && along >= asked) return { legIndex: lo + 1, stationMm: Math.round((along - asked) * 10) / 10 };
    return { legIndex: lo, stationMm: Math.round(along * 10) / 10 };
  };
  const nodeOverrides: Record<string, DuctNodeOverride> = {};
  for (const [key, override] of Object.entries(spec.nodeOverrides)) {
    const index = Number(key);
    if (index === node) continue;
    if (index <= lo) nodeOverrides[String(index)] = override;
    else if (index >= hi) nodeOverrides[String(index + shift)] = override;
    // (A vertex inside the straight carries no fitting of its own.)
  }
  const own = spec.nodeOverrides[String(node)];
  if (own) {
    // The transition's taper goes with it; an elbow's choices stay at the elbow.
    const { taperDeg, ...rest } = own;
    if (node === lo && Object.keys(rest).length) nodeOverrides[String(lo)] = { ...(nodeOverrides[String(lo)] ?? {}), ...rest };
    if (taperDeg !== undefined) nodeOverrides[String(boundaryVertex)] = { ...(nodeOverrides[String(boundaryVertex)] ?? {}), taperDeg };
  }
  const inline = spec.inline?.map((item) => ({ ...item, ...relocate(item.legIndex, item.stationMm) }));
  const changed = new Map<string, HvacElement>([[element.id, ductRunElementWithSpec(element, {
    ...spec, path, legs: sections, nodeOverrides, ...(inline ? { inline } : {}),
  })]]);
  for (const branch of ductBranchesOf(element.id, scene)) {
    const start = branch.spec.start;
    if (start.kind !== 'tap') continue;
    const at = relocate(start.legIndex, start.stationMm);
    if (at.legIndex === start.legIndex && Math.abs(at.stationMm - start.stationMm) < 0.05) continue;
    changed.set(branch.element.id, ductRunElementWithSpec(branch.element, { ...branch.spec, start: { ...start, ...at } }));
  }
  const moved = asked - stretch.atMm;
  return {
    updates: settleInPlace(scene, changed, settings),
    notes: ['the take-offs and accessories on the straight keep their places'],
    action: `Transition moved ${Math.round(Math.abs(moved))} mm ${moved > 0 ? 'on' : 'back'} along the straight`,
    refocus: { runId: element.id, key: `transition:${boundaryVertex}` },
  };
}

function editLegLength(scene: readonly HvacElement[], settings: DuctDesignSettings, edit: Extract<DuctSegmentEdit, { kind: 'leg-length' }>): DuctSegmentEditResult {
  const element = scene.find((candidate) => candidate.id === edit.runId);
  const spec = element ? readDuctRunSpec(element) : null;
  if (!element || !spec) return refuse('The run is no longer in the drawing.');
  if (spec.legacy) return refuse('An old straight duct stub has no straights to size: redraw it.');
  if (spec.locked) return refuse('The run is locked.');
  const legs = ductLegs(spec);
  const leg = legs[edit.legIndex];
  if (!leg) return refuse('That straight is no longer on the run.');
  const flexTail = spec.end.kind === 'terminal' && spec.end.flex && spec.path.length >= 2;
  if (flexTail && edit.legIndex === spec.legs.length - 1) return refuse('A flexible runout bends to its terminal: set the runout\'s length instead.');
  if (leg.sloped) return refuse('A sloped leg cannot be given a length.');
  const noun = leg.vertical ? 'Riser' : 'Straight';
  if (!Number.isFinite(edit.lengthMm) || edit.lengthMm < MIN_STRAIGHT_MM) return refuse(`A ${noun.toLowerCase()} is at least ${MIN_STRAIGHT_MM} mm long.`);
  const target = Math.round(edit.lengthMm * 10) / 10;
  if (Math.abs(target - leg.lengthMm) < 0.5) return refuse(`${noun} ${edit.legIndex + 1} is ${Math.round(leg.lengthMm)} mm already.`);
  const moved = moveDuctNetwork({
    before: scene, after: scene, movedEquipmentIds: new Set(), runIds: new Set(), segment: null, delta: ZERO3, settings,
    legLength: { runId: edit.runId, legIndex: edit.legIndex, lengthMm: target, grow: edit.grow ?? 'end' },
  });
  if (moved.legLengthRefused) {
    // ("The run to SAD-2 is held …" reads on mid-sentence as "the run to SAD-2"; a run's own tag stays as it is.)
    const why = moved.legLengthRefused.replace(/^(The|A) /, (word) => word.toLowerCase());
    return refuse(`${noun} ${edit.legIndex + 1} cannot be ${Math.round(target)} mm: ${why}`);
  }
  return {
    updates: moved.runs, notes: moved.messages,
    action: `Duct ${noun.toLowerCase()} ${edit.legIndex + 1} ${Math.round(target)} mm`,
  };
}

/** Apply an edit to the drawing: every element it changes, or why it cannot be made. */
export function applyDuctSegmentEdit(scene: readonly HvacElement[], settings: DuctDesignSettings, edit: DuctSegmentEdit): DuctSegmentEditResult {
  switch (edit.kind) {
    case 'leg-section': return editLegSection(scene, settings, edit);
    case 'node': return editNode(scene, settings, edit);
    case 'tap': return editTap(scene, settings, edit);
    case 'tap-tee': return editTapTee(scene, settings, edit);
    case 'start': return editStart(scene, settings, edit);
    case 'split': return editSplit(scene, settings, edit);
    case 'split-share': return editSplitShare(scene, settings, edit);
    case 'split-throat': return editSplitThroat(scene, settings, edit);
    case 'fire-damper': return editFireDamper(scene, settings, edit);
    case 'end': return editEnd(scene, settings, edit);
    case 'insulation': return editInsulation(scene, settings, edit);
    case 'runout': return editRunout(scene, settings, edit);
    case 'terminal': return editTerminal(scene, settings, edit);
    case 'inline-add':
    case 'inline-remove':
    case 'inline-length': return editInline(scene, settings, edit);
    case 'inline-move':
    case 'inline-door': return editInlineValue(scene, settings, edit);
    case 'tap-station': return editTapStation(scene, settings, edit);
    case 'transition-move': return editTransitionMove(scene, settings, edit);
    case 'runout-length': return editRunoutLength(scene, settings, edit);
    case 'leg-length': return editLegLength(scene, settings, edit);
    default: return refuse('Unknown edit.');
  }
}

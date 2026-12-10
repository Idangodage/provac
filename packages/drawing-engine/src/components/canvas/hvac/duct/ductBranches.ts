/**
 * Branch geometry: where a take-off leaves its parent run, and where each
 * outlet of an end split sits. Every outlet depends only on the parent and
 * its own branch size, so adding the second branch of a split never moves the
 * first one.
 *
 * Plan frame of a parent leg: `d` = leg direction, `n` = (−d.y, d.x); side +1
 * leaves along +n. Branches share the parent's clear bottom (flat bottom).
 */
import type { Point2D } from '../../../../types';

import { resolveVaneType, shoeLeadInMm, transitionSlopeMm, vaneCountOnDiagonal, vaneSectionsFor, type DuctVaneSpec } from './ductFittingRules';
import { add, dot, ductLegs, radiusElbowGeometry, scale, sub, type DuctLegGeometry, type ElbowPlanGeometry } from './ductGeometry';
import { radiusTakeoffCollarMm, radiusTakeoffShape } from './ductRadiusTakeoff';
import { roundMainLeavingDirection, roundMainTapGeometry, wyeLegLengthMm } from './ductRoundFittings';
import type { DuctDesignSettings } from './ductSettings';
import { smoothYShape, smoothYThroatRatio, type SmoothYShape } from './ductSmoothY';
import {
  isRoundLeg,
  isRoundMainTapStyle,
  isRoundTapStyle,
  isSmoothYEnd,
  splitAngleOf,
  type DuctLeg,
  type DuctRunSpec,
  type DuctSide,
  type DuctSplitAngle,
  type DuctSplitStyle,
  type DuctTapStart,
  type DuctTapStyle,
} from './ductTypes';

/** Shoe (45° entry) lead-in: L = W/4, 102 mm minimum (SMACNA Fig. 2-6). */
export { shoeLeadInMm };

type SplitSettings = Pick<DuctDesignSettings, 'elbowNeckMm' | 'elbowCentrelineRatio' | 'vaneType' | 'transitionTaperDeg'>;

/** A divided-flow Y's legs are at least this wide; a narrower share is a bullhead tee's job (practice, SMACNA Fig. 2-5). */
export const DIVIDED_FLOW_MIN_LEG_MM = 100;

/**
 * The width of a divided-flow Y's leg on `side`: its share of the inlet's
 * width (mm, whole), the two adding up to the inlet's.
 */
export function dividedFlowLegWidthMm(inletWidthMm: number, share: number, side: DuctSide): number {
  const plus = Math.min(inletWidthMm - 1, Math.max(1, Math.round(inletWidthMm * share)));
  return side === 1 ? plus : inletWidthMm - plus;
}

/**
 * A divided-flow Y's leg, in the fitting's frame (along the inlet, across to
 * the leg's side): its section (its share of the inlet's width, the inlet's
 * height), its radius elbow (R/W at least 1 on its own width, as SMACNA Fig.
 * 2-5 shows it), and the transition inside the fitting that takes it to its
 * outlet's size (flat on the bottom, at the design taper). `alongMm` and
 * `acrossMm`: where the outlet's flange is, from the inlet's centre.
 */
export function dividedFlowLeg(
  inlet: DuctLeg, outlet: DuctLeg, share: number, side: DuctSide, angleDeg: DuctSplitAngle, settings: SplitSettings, taper = false,
): { leg: DuctLeg; offsetMm: number; radiusMm: number; setbackMm: number; transitionMm: number; alongMm: number; acrossMm: number; tapered: boolean } {
  const width = dividedFlowLegWidthMm(inlet.widthMm, share, side);
  const leg: DuctLeg = { widthMm: width, heightMm: inlet.heightMm };
  const offsetMm = side * (inlet.widthMm / 2 - width / 2);
  const radiusMm = Math.max(1, settings.elbowCentrelineRatio) * width;
  const setbackMm = angleDeg === 45 ? radiusMm * Math.tan(Math.PI / 8) : radiusMm;
  // A tapered leg (a 90° Y set so, its outlet rectangular at the inlet's depth): its width goes to the outlet's in
  // its bend, the heel on its own curve; nothing after it. Its outlet's centre sits half the change further on.
  const tapered = taper && angleDeg === 90 && !isRoundLeg(outlet) && Math.abs(outlet.heightMm - inlet.heightMm) < 0.5;
  if (tapered) {
    const neck = settings.elbowNeckMm;
    return {
      leg, offsetMm, radiusMm, setbackMm, transitionMm: 0, tapered,
      alongMm: neck + setbackMm + (outlet.widthMm - width) / 2, acrossMm: offsetMm + side * (setbackMm + neck),
    };
  }
  const transitionMm = sameSize(leg, outlet) ? 0 : 2 * settings.elbowNeckMm + transitionSlopeMm(leg, outlet, settings.transitionTaperDeg);
  // The elbow's corner past the neck, then its leg out of the turn: its outlet neck and the transition on its new line.
  const neck = settings.elbowNeckMm;
  const run = setbackMm + neck + transitionMm;
  const c = Math.SQRT1_2;
  return angleDeg === 45
    ? { leg, offsetMm, radiusMm, setbackMm, transitionMm, alongMm: neck + setbackMm + run * c, acrossMm: offsetMm + side * run * c, tapered }
    : { leg, offsetMm, radiusMm, setbackMm, transitionMm, alongMm: neck + setbackMm, acrossMm: offsetMm + side * run, tapered };
}

/**
 * A tapered leg's bend (a divided-flow Y set to taper its legs): its throat on the arc of the leg as it starts (the
 * elbow's centre, its centreline radius less half the leg's starting width), its heel on a curve the width grows or
 * shrinks along, evenly with the turn, to `endWidthMm`. Samples from the bend's start to its end: the centreline
 * point, the radial direction across it, and the half-width there (plan).
 */
export function taperedLegSamples(elbow: ElbowPlanGeometry, startWidthMm: number, endWidthMm: number, segments = 12): Array<{ point: Point2D; across: Point2D; halfWidthMm: number }> {
  const centre = elbow.arcCentre;
  // (A radius elbow always has its centre; a square one, none: its corner, the width changing across it.)
  if (!centre) {
    const across = { x: -elbow.inDirection.y, y: elbow.inDirection.x };
    return [{ point: elbow.bendStart, across, halfWidthMm: startWidthMm / 2 }, { point: elbow.bendEnd, across: { x: -elbow.outDirection.y, y: elbow.outDirection.x }, halfWidthMm: endWidthMm / 2 }];
  }
  const throat = elbow.centrelineRadiusMm - startWidthMm / 2;
  const first = { x: (elbow.bendStart.x - centre.x) / elbow.centrelineRadiusMm, y: (elbow.bendStart.y - centre.y) / elbow.centrelineRadiusMm };
  const total = (elbow.angleDeg * Math.PI) / 180;
  const out: Array<{ point: Point2D; across: Point2D; halfWidthMm: number }> = [];
  for (let index = 0; index <= segments; index += 1) {
    const t = index / segments;
    const turn = elbow.turnSign * total * t;
    const across = { x: first.x * Math.cos(turn) - first.y * Math.sin(turn), y: first.x * Math.sin(turn) + first.y * Math.cos(turn) };
    const width = startWidthMm + (endWidthMm - startWidthMm) * t;
    const radius = throat + width / 2;
    out.push({ point: { x: centre.x + across.x * radius, y: centre.y + across.y * radius }, across, halfWidthMm: width / 2 });
  }
  return out;
}

function sameSize(a: DuctLeg, b: DuctLeg): boolean {
  return Math.abs(a.widthMm - b.widthMm) < 0.5 && Math.abs(a.heightMm - b.heightMm) < 0.5 && (a.diameterMm === undefined) === (b.diameterMm === undefined);
}

export function legNormal(direction: Point2D): Point2D {
  return { x: -direction.y, y: direction.x };
}

export interface TapAttachment {
  parentLeg: DuctLegGeometry;
  parentSection: DuctLeg;
  /** Centre of the branch opening on the parent's outside wall. */
  wallPoint: Point2D;
  /** Direction the branch leaves in (unit, square to the parent). */
  direction: Point2D;
  parentDirection: Point2D;
  /** Clear bottom level, shared with the parent. */
  bottomZ: number;
  leadInMm: number;
  /** Take-off collar length along the branch (a shoe needs room for its 45° lead-in, a radius take-off for its sweep). */
  collarLengthMm: number;
  /** Round collars: the opening diameter cut in the parent (the cone mouth for a conical tap). */
  openingDiameterMm: number | null;
  /** Station range the take-off keeps clear on the parent leg (lead-in included). */
  openingFromMm: number;
  openingToMm: number;
  /** A radius take-off: its heel meets the wall this far short of `openingToMm`, where the hole in the main ends. */
  heelInMm?: number;
  /** A round main: the cylinder the collar is cut to (its saddle), for drawing the collar on the curved wall. */
  roundMain?: RoundMainCylinder;
}

/** A round main at a tap: its axis at the tap station and its outside (clear Ø + sheet). */
export interface RoundMainCylinder {
  diameterMm: number;
  sheetMm: number;
  /** The main's axis at the tap station (plan) and its height. */
  axisPoint: Point2D;
  axisZ: number;
}

export function tapAttachment(
  parent: DuctRunSpec,
  tap: { legIndex: number; stationMm: number; side: DuctSide; style: DuctTapStyle } & Partial<Pick<DuctTapStart, 'radiusRatio' | 'tee' | 'vcd'>>,
  branch: DuctLeg,
  parentSheetMm: number,
  settings: Pick<DuctDesignSettings, 'tapCollarMm' | 'conicalFlareMm' | 'vcdLengthMm'>,
): TapAttachment | null {
  const leg = ductLegs(parent)[tap.legIndex];
  const section = parent.legs[tap.legIndex];
  if (!leg || !section) return null;
  const n = legNormal(leg.direction);
  const along = add(leg.start, scale(leg.direction, tap.stationMm));
  const wallPoint = add(along, scale(n, tap.side * (section.widthMm / 2 + parentSheetMm)));
  if (isRoundLeg(section)) {
    // A round main (SMACNA Fig. 3-4 / 3-5): the branch is centred on the main's axis. A style
    // meant for a rectangular wall is drawn as a 90° tap; the planner reports the mismatch.
    const style = isRoundMainTapStyle(tap.style) ? tap.style : 'round-tee';
    const d = branch.diameterMm ?? branch.widthMm;
    const geometry = roundMainTapGeometry(style, d, settings);
    return {
      parentLeg: leg, parentSection: section, wallPoint,
      direction: roundMainLeavingDirection(geometry.angleDeg, scale(n, tap.side), leg.direction),
      parentDirection: leg.direction,
      bottomZ: leg.start.z + (section.heightMm - branch.heightMm) / 2,
      leadInMm: 0,
      collarLengthMm: geometry.collarLengthMm,
      openingDiameterMm: geometry.openingMm,
      openingFromMm: tap.stationMm - geometry.windowHalfMm,
      openingToMm: tap.stationMm + geometry.windowHalfMm,
      roundMain: { diameterMm: section.diameterMm!, sheetMm: parentSheetMm, axisPoint: along, axisZ: leg.start.z + section.heightMm / 2 },
    };
  }
  const radius = tap.style === 'radius' ? radiusTakeoffShape(branch.widthMm, tap.radiusRatio) : null;
  const leadInMm = radius ? radius.throatMm : tap.style === 'shoe-45' ? shoeLeadInMm(branch.widthMm) : 0;
  if (isRoundTapStyle(tap.style)) {
    // Round collar off the rectangular wall (SMACNA Fig. 2-6): spin-in at the branch
    // diameter, or a cone whose mouth is wider (D1 ≥ D2).
    const opening = tap.style === 'conical' ? branch.widthMm + settings.conicalFlareMm : branch.widthMm;
    return {
      parentLeg: leg, parentSection: section, wallPoint, direction: scale(n, tap.side), parentDirection: leg.direction,
      bottomZ: leg.start.z, leadInMm: 0,
      collarLengthMm: tap.style === 'conical' ? Math.max(settings.tapCollarMm, settings.conicalFlareMm + 100) : settings.tapCollarMm,
      openingDiameterMm: opening,
      openingFromMm: tap.stationMm - opening / 2,
      openingToMm: tap.stationMm + opening / 2,
    };
  }
  return {
    parentLeg: leg,
    parentSection: section,
    wallPoint,
    direction: scale(n, tap.side),
    parentDirection: leg.direction,
    bottomZ: leg.start.z,
    leadInMm,
    collarLengthMm: radius ? radiusCollarMm(tap, branch, settings) : Math.max(settings.tapCollarMm, leadInMm + 50),
    openingDiameterMm: null,
    openingFromMm: tap.stationMm - branch.widthMm / 2 - leadInMm,
    openingToMm: tap.stationMm + branch.widthMm / 2,
    ...(radius ? { heelInMm: radius.heelInMm } : {}),
  };
}

/** A radius take-off's collar: its sweep and neck, run on to a tee's branch part where that is set. */
export function radiusCollarMm(tap: Partial<Pick<DuctTapStart, 'radiusRatio' | 'tee' | 'vcd'>>, branch: DuctLeg, settings: Pick<DuctDesignSettings, 'tapCollarMm' | 'vcdLengthMm'>): number {
  return radiusTakeoffCollarMm(radiusTakeoffShape(branch.widthMm, tap.radiusRatio), settings.tapCollarMm, tap.tee?.branchMm, tap.vcd ? settings.vcdLengthMm : 0);
}

/** The collar a run's start takes on its first leg, where it can be longer than the project's: a radius take-off's. */
export function startCollarMm(start: DuctRunSpec['start'], firstLeg: DuctLeg | undefined, settings: Pick<DuctDesignSettings, 'tapCollarMm' | 'vcdLengthMm'>): number {
  return start.kind === 'tap' && start.style === 'radius' && firstLeg ? radiusCollarMm(start, firstLeg, settings) : settings.tapCollarMm;
}

/** The stretch of its parent's leg a take-off keeps to itself (stations): its opening with a margin, a tee's main part where that is set. */
export interface TapWindow {
  from: number;
  to: number;
  /** A tee's joints where they are set: the window ends there, exactly. */
  jointFromMm?: number;
  jointToMm?: number;
}

export function tapWindow(attachment: TapAttachment, tap: Pick<DuctTapStart, 'stationMm' | 'style' | 'tee'>, settings: Pick<DuctDesignSettings, 'tapWindowMarginMm'>): TapWindow {
  const from = attachment.openingFromMm - settings.tapWindowMarginMm;
  const to = attachment.openingToMm + settings.tapWindowMarginMm;
  const tee = tap.style === 'radius' ? tap.tee : undefined;
  const jointFromMm = tee?.beforeMm === undefined ? undefined : Math.min(from, tap.stationMm - tee.beforeMm);
  const jointToMm = tee?.afterMm === undefined ? undefined : Math.max(to, tap.stationMm + tee.afterMm);
  return { from: jointFromMm ?? from, to: jointToMm ?? to, ...(jointFromMm !== undefined ? { jointFromMm } : {}), ...(jointToMm !== undefined ? { jointToMm } : {}) };
}

export interface SplitOutlet {
  side: DuctSide;
  /** Where the branch run starts (the outlet's flange face). */
  point: Point2D;
  direction: Point2D;
  bottomZ: number;
}

export interface SplitBranchGeometry {
  side: DuctSide;
  /** The outlet's section: the branch run's first. */
  section: DuctLeg;
  /** The leg's section inside the fitting: a divided-flow Y's share of the inlet; else the outlet's. */
  leg: DuctLeg;
  /** A divided-flow Y: the transition inside the fitting from its leg to its outlet (flat bottom), else null. */
  transition: { from: DuctLeg; to: DuctLeg; start: Point2D; end: Point2D; lengthMm: number; slopeMm: number } | null;
  outlet: SplitOutlet;
  /** Y split: this branch's radius elbow (a tapered leg: the elbow its throat follows, at the leg's starting width). */
  elbow: ElbowPlanGeometry | null;
  /** A tapered leg (taperLegs): its bend sampled from start to end, the width going to the outlet's; else absent. */
  taper?: { samples: Array<{ point: Point2D; across: Point2D; halfWidthMm: number }> } | null;
  /** Bullhead: turning vanes guiding this outlet (SMACNA Fig. 2-5 Type 2, vanes per Fig. 2-3). */
  vaneCount: number;
  vanes: { spec: DuctVaneSpec; lengthMm: number; sections: number } | null;
}

export interface SplitFittingGeometry {
  style: DuctSplitStyle;
  /** The outlets' leaving angle: a Y junction's 45°, a Y split's 90° (a wye's legs leave at 45°, a bullhead's at 90°). */
  angleDeg?: DuctSplitAngle;
  /** A divided-flow Y: the +1 side's share of the air (its leg's share of the inlet); null for any other split. */
  share: number | null;
  /**
   * A smooth Y (ductSmoothY): its one body, in the frame of the run's end (`origin`, `direction`, `normal`); null for any
   * other split, and for a plain Y drawn before whose outlet is shallower than its run (it keeps its two elbows).
   */
  smooth: SmoothYShape | null;
  /** A smooth Y's r/W (its throats over its outlets' widths); null for any other split. */
  throatRatio: number | null;
  /** A divided-flow Y's splitter blade on the plan: from the inlet's end along its axis, where the legs part. */
  splitter: { from: Point2D; to: Point2D } | null;
  origin: Point2D;
  direction: Point2D;
  normal: Point2D;
  parentSection: DuctLeg;
  bottomZ: number;
  /** Bullhead body depth along the parent axis. */
  depthMm: number;
  neckMm: number;
  branches: SplitBranchGeometry[];
  cappedSides: DuctSide[];
}

/**
 * A smooth Y's throats, for a run split by `style` at `angleDeg`: its r/W, and whether it was made as one (`stored`: a
 * Y made since the smooth Y, or a split still to be made), which keeps its legs at the run's depth, a shallower outlet
 * after a transition; a plain Y drawn before keeps its outlets at their own depth, where its branches are. Null for any
 * other split (a bullhead, a wye, a Y junction, a divided-flow Y).
 */
export function smoothYThroatsOf(
  parent: DuctRunSpec, style: DuctSplitStyle, angleDeg: DuctSplitAngle, settings: Pick<DuctDesignSettings, 'elbowCentrelineRatio'>,
): { ratio: number; stored: boolean } | null {
  if (style !== 'y' || angleDeg !== 90) return null;
  const end = parent.end;
  if (end.kind === 'split' && end.style === 'y') {
    if (!isSmoothYEnd(end)) return null;
    return { ratio: smoothYThroatRatio(end.throatRatio, settings.elbowCentrelineRatio), stored: end.throatRatio !== undefined };
  }
  // No split yet (its first branch being drawn), or another split asked as a Y: the Y it would be made as.
  return { ratio: smoothYThroatRatio(undefined, settings.elbowCentrelineRatio), stored: true };
}

function parentEnd(parent: DuctRunSpec): { leg: DuctLegGeometry; section: DuctLeg } | null {
  const legs = ductLegs(parent);
  const leg = legs[legs.length - 1];
  const section = parent.legs[parent.legs.length - 1];
  return leg && section ? { leg, section } : null;
}

function branchGeometry(
  style: DuctSplitStyle,
  end: { leg: DuctLegGeometry; section: DuctLeg },
  side: DuctSide,
  branch: DuctLeg,
  parentSheetMm: number,
  settings: SplitSettings,
  angleDeg: DuctSplitAngle,
  share: number | null,
  taper = false,
  smooth: { ratio: number; stored: boolean } | null = null,
): SplitBranchGeometry {
  const origin = { x: end.leg.end.x, y: end.leg.end.y };
  const d = end.leg.direction;
  const n = legNormal(d);
  const out = scale(n, side);
  const neck = settings.elbowNeckMm;
  if (smooth && style === 'y' && share === null) {
    // A smooth Y's leg (ductSmoothY): its throat continues the run's wall at r = (r/W) × W, its outlet a neck past the
    // throat's end, wherever the other leg is. Made as one, the leg keeps the run's depth and a shallower outlet follows
    // a transition (flat bottom); a plain Y drawn before keeps its outlet at its own depth.
    const radius = smooth.ratio * branch.widthMm + branch.widthMm / 2;
    const leg: DuctLeg = smooth.stored ? { widthMm: branch.widthMm, heightMm: end.section.heightMm } : branch;
    const transitionMm = smooth.stored && !sameSize(leg, branch) ? 2 * neck + transitionSlopeMm(leg, branch, settings.transitionTaperDeg) : 0;
    const corner = add(add(origin, scale(n, side * (end.section.widthMm / 2 - branch.widthMm / 2))), scale(d, neck + radius));
    const elbow = radiusElbowGeometry(corner, d, out, radius, neck);
    const point = add(elbow.endPoint, scale(out, transitionMm));
    return {
      side, section: branch, leg, elbow, vaneCount: 0, vanes: null,
      transition: transitionMm > 0
        ? { from: leg, to: branch, start: elbow.endPoint, end: point, lengthMm: transitionMm, slopeMm: transitionMm - 2 * neck }
        : null,
      outlet: { side, point, direction: out, bottomZ: end.leg.end.z },
    };
  }
  if (style === 'wye') {
    // Round wye (SMACNA Fig. 3-5): each leg leaves at 45°, 3A/2 to its outlet, centred on the main's axis.
    const direction = roundMainLeavingDirection(45, out, d);
    const point = add(origin, scale(direction, wyeLegLengthMm(end.section.widthMm)));
    return {
      side, section: branch, leg: branch, transition: null, elbow: null, vaneCount: 0, vanes: null,
      outlet: { side, point, direction, bottomZ: end.leg.end.z + (end.section.heightMm - branch.heightMm) / 2 },
    };
  }
  if (style === 'bullhead') {
    const point = add(add(origin, scale(d, neck + branch.widthMm / 2)), scale(n, side * (end.section.widthMm / 2 + parentSheetMm)));
    const spec = resolveVaneType(settings.vaneType, branch.heightMm);
    return {
      side, section: branch, leg: branch, transition: null, outlet: { side, point, direction: out, bottomZ: end.leg.end.z }, elbow: null,
      vaneCount: vaneCountOnDiagonal(branch.widthMm, spec),
      vanes: { spec, lengthMm: branch.heightMm, sections: vaneSectionsFor(branch.heightMm, spec) },
    };
  }
  const leaving = angleDeg === 45 ? roundMainLeavingDirection(45, out, d) : out;
  if (share !== null) {
    // Y (divided flow, SMACNA Fig. 2-5): the splitter gives this leg its share of the inlet, so it starts at the
    // inlet's velocity; it turns on its own radius elbow, then a transition inside the fitting takes it to its outlet.
    const shaped = dividedFlowLeg(end.section, branch, share, side, angleDeg, settings, taper);
    const corner = add(add(origin, scale(n, shaped.offsetMm)), scale(d, neck + shaped.setbackMm));
    const elbow = radiusElbowGeometry(corner, d, leaving, shaped.radiusMm, neck);
    if (shaped.tapered) {
      // Its bend takes it to its outlet's width: the outlet straight after its neck.
      const samples = taperedLegSamples(elbow, shaped.leg.widthMm, branch.widthMm);
      const point = add(samples[samples.length - 1]!.point, scale(leaving, neck));
      return {
        side, section: branch, leg: shaped.leg, elbow, taper: { samples }, vaneCount: 0, vanes: null, transition: null,
        outlet: { side, point, direction: leaving, bottomZ: end.leg.end.z },
      };
    }
    const point = add(elbow.endPoint, scale(leaving, shaped.transitionMm));
    return {
      side, section: branch, leg: shaped.leg, elbow, vaneCount: 0, vanes: null,
      transition: shaped.transitionMm > 0 ? {
        from: shaped.leg, to: branch, start: elbow.endPoint, end: point, lengthMm: shaped.transitionMm,
        slopeMm: shaped.transitionMm - 2 * settings.elbowNeckMm,
      } : null,
      outlet: { side, point, direction: leaving, bottomZ: end.leg.end.z },
    };
  }
  // Y as drawn before the splitter: this branch keeps its own width of the parent, flush with its side wall, and
  // turns onto its outlet on a radius elbow: 90° (outlets square to the run), or 45° (a Y junction, its legs as a wye's).
  const offset = side * (end.section.widthMm / 2 - branch.widthMm / 2);
  const radius = Math.max(0.5, settings.elbowCentrelineRatio) * branch.widthMm;
  const setback = angleDeg === 45 ? radius * Math.tan(Math.PI / 8) : radius;
  const corner = add(add(origin, scale(n, offset)), scale(d, neck + setback));
  const elbow = radiusElbowGeometry(corner, d, leaving, radius, neck);
  return { side, section: branch, leg: branch, transition: null, outlet: { side, point: elbow.endPoint, direction: leaving, bottomZ: end.leg.end.z }, elbow, vaneCount: 0, vanes: null };
}

/** A divided-flow Y's splitter share on a run's split end (null for any other split, or a Y drawn before it). */
export function splitShareOf(parent: DuctRunSpec, style: DuctSplitStyle): number | null {
  return style === 'y' && parent.end.kind === 'split' && parent.end.style === 'y' && parent.end.share !== undefined ? parent.end.share : null;
}

/** Whether a run's divided-flow Y tapers its legs to its outlets (taperLegs). */
export function splitTapersOf(parent: DuctRunSpec, style: DuctSplitStyle): boolean {
  return splitShareOf(parent, style) !== null && parent.end.kind === 'split' && parent.end.taperLegs === true;
}

export function splitOutlet(
  parent: DuctRunSpec,
  style: DuctSplitStyle,
  side: DuctSide,
  branch: DuctLeg,
  parentSheetMm: number,
  settings: SplitSettings,
  angleDeg: DuctSplitAngle = splitAngleOf(parent.end),
): SplitOutlet | null {
  const end = parentEnd(parent);
  return end
    ? branchGeometry(style, end, side, branch, parentSheetMm, settings, angleDeg, splitShareOf(parent, style), splitTapersOf(parent, style), smoothYThroatsOf(parent, style, angleDeg, settings)).outlet
    : null;
}

export function splitFitting(
  parent: DuctRunSpec,
  style: DuctSplitStyle,
  branches: Array<{ side: DuctSide; section: DuctLeg }>,
  parentSheetMm: number,
  settings: SplitSettings,
  angleDeg: DuctSplitAngle = splitAngleOf(parent.end),
): SplitFittingGeometry | null {
  const end = parentEnd(parent);
  if (!end) return null;
  const present = ([1, -1] as const)
    .map((side) => branches.find((branch) => branch.side === side))
    .filter((branch): branch is { side: DuctSide; section: DuctLeg } => Boolean(branch));
  const widest = Math.max(0, ...present.map((branch) => branch.section.widthMm));
  const share = splitShareOf(parent, style);
  const taper = splitTapersOf(parent, style);
  const throats = smoothYThroatsOf(parent, style, angleDeg, settings);
  const geometries = present.map((branch) => branchGeometry(style, end, branch.side, branch.section, parentSheetMm, settings, angleDeg, share, taper, throats));
  // The smooth Y's one body. A plain Y drawn before whose outlet is shallower than its run keeps its two elbows: its
  // outlets stay at their own depth, where its branches are.
  const smooth = throats && (throats.stored || present.every((branch) => branch.section.heightMm >= end.section.heightMm - 0.5))
    ? smoothYShape(end.section.widthMm, present.map((branch) => ({ side: branch.side, widthMm: branch.section.widthMm })), throats.ratio, settings.elbowNeckMm)
    : null;
  const origin = { x: end.leg.end.x, y: end.leg.end.y };
  const d = end.leg.direction;
  const n = legNormal(d);
  /** How far along the main a face (centre `point`, square to `direction`, `half` wide) reaches. */
  const reach = (point: Point2D, direction: Point2D, half: number) => dot(sub(point, origin), d) + half * Math.abs(direction.x * d.y - direction.y * d.x);
  // A wye reaches 3A/2 along each 45° leg: its depth along the main is that leg's run plus half the widest outlet.
  // A Y junction reaches as far as its farthest outlet's outer corner; a divided-flow Y as far as its legs' elbows
  // and transitions reach (each to its outlet's flange).
  // A smooth Y reaches its farthest far wall (its transitions run on across the run, not along it).
  const depthMm = smooth ? smooth.reachMm : style === 'wye'
    ? wyeLegLengthMm(end.section.widthMm) * Math.SQRT1_2 + (widest > 0 ? widest : end.section.widthMm) / 2
    : style === 'y' && share !== null
      ? Math.max(settings.elbowNeckMm + end.section.widthMm / 2, ...geometries.flatMap((geometry) => [
        reach(geometry.elbow!.endPoint, geometry.outlet.direction, geometry.leg.widthMm / 2),
        reach(geometry.outlet.point, geometry.outlet.direction, geometry.section.widthMm / 2),
      ]))
      : style === 'y' && angleDeg === 45
        ? Math.max(settings.elbowNeckMm + end.section.widthMm / 2, ...geometries.map((geometry) =>
          (geometry.outlet.point.x - origin.x) * d.x + (geometry.outlet.point.y - origin.y) * d.y + (geometry.section.widthMm / 2) * Math.SQRT1_2))
        : settings.elbowNeckMm + (widest > 0 ? widest : end.section.widthMm / 2);
  // The splitter: where the legs share a wall, from the inlet's end over the elbows' necks.
  const splitterAt = share !== null ? end.section.widthMm / 2 - dividedFlowLegWidthMm(end.section.widthMm, share, 1) : 0;
  return {
    style,
    angleDeg: style === 'wye' ? 45 : style === 'y' ? angleDeg : 90,
    share,
    smooth,
    throatRatio: throats?.ratio ?? null,
    splitter: share !== null
      ? { from: add(origin, scale(n, splitterAt)), to: add(add(origin, scale(n, splitterAt)), scale(d, settings.elbowNeckMm)) }
      : null,
    origin,
    direction: end.leg.direction,
    normal: legNormal(end.leg.direction),
    parentSection: end.section,
    bottomZ: end.leg.end.z,
    depthMm,
    neckMm: settings.elbowNeckMm,
    branches: geometries,
    cappedSides: ([1, -1] as const).filter((side) => !present.some((branch) => branch.side === side)),
  };
}

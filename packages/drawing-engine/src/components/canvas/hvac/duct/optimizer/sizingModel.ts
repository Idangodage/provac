/**
 * The priced physics the optimiser works with: what a metre of a section, a
 * fitting or a runout costs (ductEconomics.ts, SMACNA gauges) and what
 * pressure it loses at a flow (Darcy–Weisbach friction and the fitting losses
 * of ductPressure.ts). The same functions the verification uses, so the model
 * and the planned result agree to within the geometry the realiser settles.
 */
import type { Point2D } from '../../../../../types';
import { PACKAGED_COLLAR_TAPER_DEG } from '../airSystemUnits';
import { portEntryDirection } from '../ductAirPorts';
import { branchStubMm, contextInsulationMm, dirToWorld, flexClear, flexFit, flexOk, runoutStaysOut, toWorld, type ServiceCtx, type TerminalCtx } from '../ductAutoContext';
import { radiusCollarMm, shoeLeadInMm } from '../ductBranches';
import { clearanceSkinMm } from '../ductClearance';
import { damperCost, energyPricePerPa, fittingCost, flexCost, sectionCostPerMetre, type SectionCostContext } from '../ductEconomics';
import { transitionSlopeMm } from '../ductFittingRules';
import { flexCurve, type DuctFlexGeometry } from '../ductFlex';
import {
  dividedFlowOutletLossPa,
  elbowCoefficient,
  FITTING_LOSS_COEFFICIENTS,
  flexBendLossPa,
  mainPassageLossPa,
  splitOutletLossPa,
  takeoffBranchLossPa,
  transitionCoefficient,
} from '../ductPressure';
import { radiusTakeoffShape } from '../ductRadiusTakeoff';
import { maxRoundBranchMm, roundMainTapGeometry, roundReducerMinLengthMm, wyeLegLengthMm } from '../ductRoundFittings';
import { SMACNA_TABLE_3_1 } from '../ductRoundRules';
import type { DuctDesignSettings } from '../ductSettings';
import { ductRectStepMm, ductRoundSizesMm, isOnStep, nearestStep, onStep } from '../ductSizeCatalog';
import { frictionPaPerM, sizingLimits, velocityMs, velocityPressurePa } from '../ductSizing';
import { SMOOTH_Y, smoothYOutlet } from '../ductSmoothY';
import { isRoundLeg, isRoundMainTapStyle, roundLeg, type DuctConstruction, type DuctLeg, type DuctService, type DuctSplitStyle, type DuctSystemShape, type DuctTapStart, type DuctTapStyle } from '../ductTypes';

/** The system's shape the catalogues follow: rectangular throughout, a rectangular main with round branches, round, or mixed. */
export type ShapeMode = DuctSystemShape;

/** Slowest trunk air the catalogue offers (m/s): at about 2 USD a pascal, bigger ducts do not pay back (practice). */
const MIN_TRUNK_VELOCITY_MS = 1.8;
/** Largest rectangular section height tried (mm). */
export const MAX_RECT_HEIGHT_MM = 600;
/**
 * Deepest rectangular section offered where no section up to MAX_RECT_HEIGHT_MM carries the flow within the trunk
 * velocity (a large unit's main: 34,000 m³/h needs about 2.7 m × 0.7 m at 5 m/s), as deep as the void takes (mm,
 * practice).
 */
export const MAX_DEEP_RECT_HEIGHT_MM = 1000;
/** Where even those are too small: the slowest sections the void takes, up to this much faster than the slowest (practice). */
const OVER_CAP_SPREAD = 1.15;

export interface CostLoss {
  cost: number;
  loss: number;
}

/**
 * The shallowest rectangular trunk that carries a flow within the service's trunk velocity, whatever a void takes
 * (width ≥ height, aspect ≤ 4, on the fabricator's step, up to MAX_DEEP_RECT_HEIGHT_MM deep; the narrowest at that
 * depth): the main a void must hold. Null where none does.
 */
export function shallowestRectTrunk(settings: DuctDesignSettings, service: DuctService, airflowM3h: number): DuctLeg | null {
  if (airflowM3h <= 0) return null;
  const cap = sizingLimits(settings, service, 'trunk').maxVelocityMs;
  const step = ductRectStepMm(settings);
  for (let i = Math.ceil(100 / step - 1e-9); onStep(i, step) <= MAX_DEEP_RECT_HEIGHT_MM + 1e-6; i += 1) {
    const h = onStep(i, step);
    for (let j = i; onStep(j, step) <= 4 * h + 1e-6; j += 1) {
      const leg = { widthMm: onStep(j, step), heightMm: h };
      if (velocityMs(leg, airflowM3h) <= cap * 1.001) return leg;
    }
  }
  return null;
}

/** The smallest round size the stock offers that carries a flow within the service's trunk velocity (null: none does). */
export function smallestRoundTrunk(settings: DuctDesignSettings, service: DuctService, airflowM3h: number): DuctLeg | null {
  if (airflowM3h <= 0) return null;
  const cap = sizingLimits(settings, service, 'trunk').maxVelocityMs;
  const size = [...ductRoundSizesMm(settings)].sort((a, b) => a - b).find((d) => velocityMs(roundLeg(d), airflowM3h) <= cap * 1.001);
  return size === undefined ? null : roundLeg(size);
}

export class SizingModel {
  readonly settings: DuctDesignSettings;
  readonly costContext: SectionCostContext;
  /** The ducts' insulation on each face (mm; 0: bare): their body outside the sheet. */
  readonly insulationMm: number;
  /** What it adds to the clearance a route keeps (mm; ductClearance.ts): where a duct may go, not how thick it is. */
  readonly skinMm: number;
  /** Clear bottom to soffit less the sheet, insulation and a hanger allowance (mm). */
  readonly maxHeightMm: number;
  /** The service's placeholder terminal drop (a terminal without its own figure). */
  readonly terminalDropPa: number;
  readonly returnFlow: boolean;
  /** Currency per pascal of fan pressure (present worth of the energy). */
  readonly pricePerPa: number;
  /** The round sizes the catalogue offers (mm, ascending as stocked): the stock list, or the inch series. */
  readonly roundSizesMm: readonly number[];
  /**
   * Rectangular splits sized as bullhead tees, not smooth Ys: set only while ductOptimizer sizes its fallback, a tree
   * no smooth Y gave a clean design for (sizingDp's splitStylesFor).
   */
  bullheadSplits = false;

  constructor(readonly ctx: ServiceCtx, readonly shape: ShapeMode, unitAirflowM3h: number) {
    this.settings = ctx.settings;
    this.insulationMm = contextInsulationMm(ctx);
    this.skinMm = clearanceSkinMm(this.insulationMm);
    this.costContext = { service: ctx.service, construction: ctx.construction, settings: ctx.settings, insulationMm: this.insulationMm };
    this.maxHeightMm = ctx.maxHeightMm;
    this.terminalDropPa = ctx.service === 'return' ? ctx.settings.autoGrilleDropPa : ctx.settings.autoDiffuserDropPa;
    this.returnFlow = ctx.service === 'return';
    this.pricePerPa = energyPricePerPa(unitAirflowM3h, ctx.settings);
    this.roundSizesMm = ductRoundSizesMm(ctx.settings);
  }

  /** A terminal's own drop at its airflow (a filter grille's media included), else the service's. */
  terminalDrop(terminal: { dropPa?: number }): number {
    return terminal.dropPa ?? this.terminalDropPa;
  }

  // ---- Catalogues ----

  /** The fabricator's rectangular step (mm): the metric step, or 2 in for the inch series. */
  get rectStepMm(): number {
    return ductRectStepMm(this.settings);
  }

  /** The rectangles a step gives from 100 mm up to `maxHeightMm` (width ≥ height, aspect ≤ 4), heights ascending. */
  private rectangles(maxHeightMm: number, keep: (leg: DuctLeg) => boolean, firstPerHeight = false): DuctLeg[] {
    const step = this.rectStepMm;
    const out: DuctLeg[] = [];
    for (let i = Math.ceil(100 / step - 1e-9); onStep(i, step) <= maxHeightMm + 1e-6; i += 1) {
      const h = onStep(i, step);
      for (let j = i; onStep(j, step) <= 4 * h + 1e-6; j += 1) {
        const leg = { widthMm: onStep(j, step), heightMm: h };
        if (!keep(leg)) continue;
        out.push(leg);
        if (firstPerHeight) break;
      }
    }
    return out;
  }

  /**
   * Trunk sections for an airflow: round stock sizes and rectangular sizes on
   * the fabricator's step (width ≥ height, aspect ≤ 4), within the velocity
   * cap and above a floor, and within the void. The shape mode filters them.
   */
  trunkOptions(airflowM3h: number, allowRect = this.shape !== 'round', allowRound = this.shape === 'round' || this.shape === 'optimal'): DuctLeg[] {
    const cap = sizingLimits(this.settings, this.ctx.service, 'trunk').maxVelocityMs;
    const out: DuctLeg[] = [];
    const fits = (leg: DuctLeg) => leg.heightMm <= this.maxHeightMm;
    const inWindow = (leg: DuctLeg) => velocityMs(leg, airflowM3h) <= cap * 1.001 && velocityMs(leg, airflowM3h) >= MIN_TRUNK_VELOCITY_MS;
    if (allowRound) {
      const sizes = this.roundSizesMm.map((d) => roundLeg(d)).filter(fits);
      const within = sizes.filter(inWindow);
      // At least the smallest that keeps under the cap, even for a tiny flow.
      const smallest = sizes.find((leg) => velocityMs(leg, airflowM3h) <= cap * 1.001);
      out.push(...(within.length ? within : smallest ? [smallest] : []));
    }
    if (allowRect) {
      const pick = (rect: DuctLeg[]): DuctLeg[] => {
        const within = rect.filter(inWindow);
        const smallest = rect.filter((leg) => velocityMs(leg, airflowM3h) <= cap * 1.001)
          .sort((a, b) => a.widthMm * a.heightMm - b.widthMm * b.heightMm)[0];
        return within.length ? within : smallest ? [smallest] : [];
      };
      let found = pick(this.rectangles(Math.min(MAX_RECT_HEIGHT_MM, this.maxHeightMm), () => true));
      // A flow no section up to 600 deep carries within the cap (a large unit's main): deeper ones, as the void takes.
      if (!found.length && this.maxHeightMm > MAX_RECT_HEIGHT_MM) {
        found = pick(this.rectangles(Math.min(MAX_DEEP_RECT_HEIGHT_MM, this.maxHeightMm), (leg) => leg.heightMm > MAX_RECT_HEIGHT_MM));
      }
      // Still none: the slowest the void takes, over the cap (the service says so: trunkOverCap), never no section.
      if (!found.length) found = this.slowestSections(airflowM3h);
      out.push(...found);
    }
    return out;
  }

  /** The rectangles the void takes (up to MAX_DEEP_RECT_HEIGHT_MM deep) that carry the flow slowest: the least over a cap none meets. */
  private slowestSections(airflowM3h: number): DuctLeg[] {
    const rect = this.rectangles(Math.min(MAX_DEEP_RECT_HEIGHT_MM, this.maxHeightMm), () => true);
    if (!rect.length) return [];
    const slowest = Math.min(...rect.map((leg) => velocityMs(leg, airflowM3h)));
    return rect.filter((leg) => velocityMs(leg, airflowM3h) <= slowest * OVER_CAP_SPREAD + 1e-9);
  }

  /**
   * Where no rectangular trunk the void takes carries the flow within the trunk velocity: the slowest one offered
   * and its velocity, and the cap (m/s). Null where one does (or the system is round).
   */
  trunkOverCap(airflowM3h: number): { section: DuctLeg; velocityMs: number; capMs: number } | null {
    if (this.shape === 'round' || airflowM3h <= 0) return null;
    const cap = sizingLimits(this.settings, this.ctx.service, 'trunk').maxVelocityMs;
    const rect = this.trunkOptions(airflowM3h, true, false);
    if (!rect.length) return null;
    const slowest = rect.reduce((best, leg) => (velocityMs(leg, airflowM3h) < velocityMs(best, airflowM3h) ? leg : best));
    const velocity = velocityMs(slowest, airflowM3h);
    return velocity > cap * 1.001 ? { section: slowest, velocityMs: velocity, capMs: cap } : null;
  }

  /**
   * The shallowest rectangular trunk that carries the flow within the trunk velocity, whatever this void takes (width
   * ≥ height, aspect ≤ 4, up to MAX_DEEP_RECT_HEIGHT_MM deep; the narrowest at that depth): the main a void must hold.
   * Null where none does.
   */
  shallowestTrunk(airflowM3h: number): DuctLeg | null {
    return shallowestRectTrunk(this.settings, this.ctx.service, airflowM3h);
  }

  /**
   * Whether the void takes any duct off the collar at all: a round size under its height (a round system's), else a
   * rectangular section it offers (trunkOptions; over the cap where none is within it). False where it takes none: no
   * design can be had (ductAutoLayout says why without searching).
   */
  voidTakesTrunk(airflowM3h: number): boolean {
    return this.shape === 'round' ? this.roundSizesMm.some((d) => d <= this.maxHeightMm + 1e-6) : this.trunkOptions(airflowM3h, true, false).length > 0;
  }

  /**
   * A round system's trunkOverCap: where no round size the void takes carries the flow within the trunk velocity, the
   * largest it takes (the slowest) and its velocity, and the cap (m/s). Null where one does, or none fits at all.
   */
  roundOverCap(airflowM3h: number): { section: DuctLeg; velocityMs: number; capMs: number } | null {
    if (airflowM3h <= 0) return null;
    const cap = sizingLimits(this.settings, this.ctx.service, 'trunk').maxVelocityMs;
    const fitting = this.roundSizesMm.filter((d) => d <= this.maxHeightMm + 1e-6);
    if (!fitting.length) return null;
    const section = roundLeg(Math.max(...fitting));
    const velocity = velocityMs(section, airflowM3h);
    return velocity > cap * 1.001 ? { section, velocityMs: velocity, capMs: cap } : null;
  }

  /**
   * Branch sizes to one terminal: round, its neck and the stock sizes above it
   * within the branch cap (at most three steps); rectangular throughout, the
   * smallest rectangles within the cap on the fabricator's step, flat (width ≥
   * height, aspect ≤ 4) — a square-to-round takes each to the neck.
   */
  branchOptions(airflowM3h: number, neckMm: number): DuctLeg[] {
    const cap = sizingLimits(this.settings, this.ctx.service, 'branch').maxVelocityMs;
    if (this.shape === 'rectangular') {
      const rect = this.rectangles(Math.min(MAX_RECT_HEIGHT_MM, this.maxHeightMm), (leg) => velocityMs(leg, airflowM3h) <= cap * 1.001, true);
      // The four smallest that keep under the cap (by area; the flatter first at a tie).
      return rect.sort((a, b) => a.widthMm * a.heightMm - b.widthMm * b.heightMm || a.heightMm - b.heightMm).slice(0, 4);
    }
    const sizes = [...new Set([neckMm, ...this.roundSizesMm.filter((d) => d > neckMm)])].sort((a, b) => a - b);
    const out: DuctLeg[] = [];
    for (const d of sizes) {
      const leg = roundLeg(d);
      if (leg.heightMm > this.maxHeightMm && d !== neckMm) break;
      // The neck always (the terminal fixes it); larger only while it earns its keep (≥ 1 m/s).
      if (d !== neckMm && velocityMs(leg, airflowM3h) < 1) break;
      if (d === neckMm || velocityMs(leg, airflowM3h) <= cap * 1.001 || out.length === 0) out.push(leg);
      if (out.length >= 4) break;
    }
    return out;
  }

  // ---- Costs and losses ----

  costPerMetre(leg: DuctLeg): number {
    return sectionCostPerMetre(leg, this.costContext);
  }

  friction(leg: DuctLeg, airflowM3h: number, lengthMm: number, material: 'galvanised' | 'flex' = 'galvanised'): number {
    return airflowM3h > 0 && lengthMm > 0 ? frictionPaPerM(leg, airflowM3h, material) * (lengthMm / 1000) : 0;
  }

  private pv(leg: DuctLeg, airflowM3h: number): number {
    return velocityPressurePa(velocityMs(leg, airflowM3h));
  }

  /** Centreline radius of an elbow on this section (rectangular R/W setting; round per SMACNA Table 3-1). */
  elbowRadiusMm(leg: DuctLeg): number {
    return isRoundLeg(leg)
      ? SMACNA_TABLE_3_1[this.settings.roundVelocityBand].ratio * leg.diameterMm!
      : this.settings.elbowCentrelineRatio * leg.widthMm;
  }

  /**
   * The shortest setback an elbow on this section can take, as the realiser
   * will specify it: a 90° turn on a rectangular section may be a square
   * vaned elbow (setback W/2, SMACNA Fig. 2-2 RE2); otherwise the radius
   * elbow's R·tan(θ/2). Neck not included.
   */
  elbowSetbackMm(leg: DuctLeg, angleDeg = 90): number {
    if (!isRoundLeg(leg) && Math.abs(angleDeg - 90) < 1) return leg.widthMm / 2;
    return this.elbowRadiusMm(leg) * Math.tan((angleDeg * Math.PI) / 360);
  }

  /**
   * How far an elbow's fitting reaches along each leg from its corner, as the
   * realiser keeps it clear of take-offs and reducers: setback, neck and a
   * margin. A rectangular 90° turn may be square vaned (the realiser says so).
   */
  bendReachMm(leg: DuctLeg, angleDeg = 90): number {
    return this.elbowSetbackMm(leg, angleDeg) + this.settings.elbowNeckMm + 25;
  }

  /** Half the length of main a take-off occupies (its opening as the planner cuts it) plus the joint margin. */
  tapWindowHalfMm(style: DuctTapStyle, branch: DuctLeg, main: DuctLeg, tap?: Pick<DuctTapStart, 'radiusRatio' | 'tee'>): number {
    const s = this.settings;
    let half: number;
    if (isRoundLeg(main) && isRoundMainTapStyle(style)) half = roundMainTapGeometry(style, branch.diameterMm ?? branch.widthMm, s).windowHalfMm;
    else if (style === 'conical') half = (branch.widthMm + s.conicalFlareMm) / 2;
    else if (style === 'shoe-45') half = branch.widthMm / 2 + shoeLeadInMm(branch.widthMm);
    else if (style === 'radius') half = branch.widthMm / 2 + radiusTakeoffShape(branch.widthMm, tap?.radiusRatio).throatMm;
    else half = branch.widthMm / 2;
    return Math.max(half + s.tapWindowMarginMm, style === 'radius' ? Math.max(tap?.tee?.beforeMm ?? 0, tap?.tee?.afterMm ?? 0) : 0);
  }

  /**
   * Straight a run ending on a terminal keeps before its end, as the realiser
   * builds it: the fitting down to the neck and a lead into the runout (the
   * lead alone where the run is already the neck size).
   */
  endStraightMm(leg: DuctLeg, neckMm: number): number {
    const neck = roundLeg(neckMm);
    return sameLeg(leg, neck) ? 400 : Math.max(400, this.transitionLengthMm(leg, neck).lengthMm + 100);
  }

  elbow(leg: DuctLeg, angleDeg: number, airflowM3h: number): CostLoss {
    const radius = this.elbowRadiusMm(leg);
    const developed = radius * (angleDeg * Math.PI) / 180 + 2 * this.settings.elbowNeckMm;
    const ratio = radius / (isRoundLeg(leg) ? leg.diameterMm! : leg.widthMm);
    return {
      // The support plan hangs each elbow within reach of both ends (about one extra hanger).
      cost: fittingCost(leg, developed, this.costContext) + 0.5 * this.settings.econHangerEach,
      loss: elbowCoefficient(isRoundLeg(leg) ? 'gored' : 'radius', ratio, angleDeg) * this.pv(leg, airflowM3h),
    };
  }

  /** Length of a transition between two sections (flat bottom; SMACNA Fig. 3-5 L2 on a round reducer). */
  transitionLengthMm(from: DuctLeg, to: DuctLeg, taperDeg = this.settings.transitionTaperDeg): { lengthMm: number; slopeMm: number; includedDeg: number } {
    const rise = Math.max(Math.abs(to.widthMm - from.widthMm) / 2, Math.abs(to.heightMm - from.heightMm));
    let slope = Math.ceil(rise / Math.tan((taperDeg * Math.PI) / 180) / 10) * 10;
    if (isRoundLeg(from) && isRoundLeg(to)) slope = Math.max(slope, Math.ceil(roundReducerMinLengthMm(from.diameterMm!, to.diameterMm!) / 10) * 10);
    const includedDeg = slope > 0 ? (2 * Math.atan(rise / slope) * 180) / Math.PI : 0;
    return { lengthMm: 2 * this.settings.elbowNeckMm + slope, slopeMm: slope, includedDeg };
  }

  /**
   * The transition off the collar the design starts from: a packaged unit's connection end takes at least
   * PACKAGED_COLLAR_TAPER_DEG (its opening is far wider than the main), any other collar the project's taper.
   */
  collarTransitionLengthMm(collar: DuctLeg, to: DuctLeg): { lengthMm: number; slopeMm: number; includedDeg: number } {
    const taper = this.ctx.port?.lead ? Math.max(this.settings.transitionTaperDeg, PACKAGED_COLLAR_TAPER_DEG) : this.settings.transitionTaperDeg;
    return this.transitionLengthMm(collar, to, taper);
  }

  /**
   * A transition from `from` (upstream in the path from the unit) to `to`,
   * carrying `airflowM3h`: its cost, and its loss judged in the flow direction
   * (supply: from → to; return: to → from).
   */
  transition(from: DuctLeg, to: DuctLeg, airflowM3h: number): CostLoss & { lengthMm: number } {
    if (sameLeg(from, to)) return { cost: 0, loss: 0, lengthMm: 0 };
    const geometry = this.transitionLengthMm(from, to);
    const bigger = areaOf(from) >= areaOf(to) ? from : to;
    const downstream = this.returnFlow ? from : to;
    const upstreamArea = areaOf(this.returnFlow ? to : from);
    const expanding = areaOf(downstream) > upstreamArea + 1e-9;
    const shapeChange = isRoundLeg(from) !== isRoundLeg(to) ? FITTING_LOSS_COEFFICIENTS.shapeChange : 0;
    return {
      cost: fittingCost(bigger, geometry.lengthMm, this.costContext),
      loss: (transitionCoefficient(geometry.includedDeg, expanding) + shapeChange) * this.pv(downstream, airflowM3h),
      lengthMm: geometry.lengthMm,
    };
  }

  /**
   * Straight a lateral or a wye leg needs on its branch before any other
   * fitting (SMACNA Fig. 3-4 / 3-5): the 45° run (the collar and damper, or
   * the wye's 3A/2 leg), the elbow back square and a margin. One formula for
   * the tree router and the sizing.
   */
  diagonalRoomMm(mainDiameterMm: number, branch: DuctLeg, wye: boolean): number {
    const size = branch.diameterMm ?? branch.widthMm;
    const setback = (this.elbowRadiusMm(branch) / size) * size * Math.tan(Math.PI / 8);
    const diagonal = (wye ? 1.5 * mainDiameterMm : this.collarLengthMm('round-lateral', branch) + this.settings.vcdLengthMm) + setback + this.settings.elbowNeckMm;
    return diagonal * Math.SQRT1_2 + setback + this.settings.elbowNeckMm + 300;
  }

  /**
   * The 45° leg the realiser lays from a lateral's collar or a wye's outlet
   * before the elbow that squares the branch back (collar, damper, that
   * elbow's setback and neck, and a margin).
   */
  diagonalLegMm(first: DuctLeg, collarMm: number, damper: boolean): number {
    const setback = this.elbowRadiusMm(roundLeg(first.diameterMm ?? first.widthMm)) * Math.tan(Math.PI / 8);
    return collarMm + (damper ? this.settings.vcdLengthMm : 0) + setback + this.settings.elbowNeckMm + 50;
  }

  /**
   * A root that turns first at the collar's own section (a square vaned elbow),
   * where the collar straight is too short for its transition: the straight
   * the next leg needs — that elbow's reach, then the transition to a trunk
   * section and that section's next elbow — the least over the sections that
   * can take a branch of Ø`branchNeckMm` (the trunk carries the take-offs),
   * among the catalogue's and ones as wide as the collar (short transitions).
   */
  turnFirstReachMm(airflowM3h: number, branchNeckMm: number): number {
    const collar: DuctLeg = { widthMm: this.ctx.port.widthMm, heightMm: this.ctx.port.heightMm };
    const neck = this.settings.elbowNeckMm;
    const heights = this.settings.sizeSeries === 'imperial' ? [6, 8, 10, 12, 14].map((inches) => onStep(inches, 25.4)) : [150, 200, 250, 300, 350];
    const wide: DuctLeg[] = this.shape === 'round' ? [] : heights
      .filter((h) => h <= this.maxHeightMm && isOnStep(h, this.rectStepMm))
      .map((h) => ({ widthMm: Math.max(100, nearestStep(collar.widthMm, this.rectStepMm)), heightMm: h }));
    const sections = [...this.trunkOptions(airflowM3h), ...wide];
    const takes = sections.filter((leg) => (isRoundLeg(leg) ? maxRoundBranchMm(leg.diameterMm!) >= branchNeckMm - 0.5 : leg.heightMm >= branchNeckMm + 50 - 0.5));
    const reach = (leg: DuctLeg) => this.collarTransitionLengthMm(collar, leg).lengthMm + this.elbowSetbackMm(leg) + neck + 25;
    return this.elbowSetbackMm(collar) + neck + 25 + Math.min(...(takes.length ? takes : sections).map(reach));
  }

  /**
   * How far past a run's end the outlet of a split runs on its own line (mm,
   * along the main), as ductBranches builds the fitting: a smooth Y's outlet a
   * neck, its throat (`throatRatio` × its width) and half its width on; a
   * bullhead's box to the outlet's centre; a wye's 3A/2 leg and the diagonal
   * to the elbow that squares it (both at 45°).
   */
  splitLeadMm(style: DuctSplitStyle, main: DuctLeg, outlet: DuctLeg, _share: number, throatRatio: number = SMOOTH_Y.defaultRatio): number {
    const neck = this.settings.elbowNeckMm;
    if (style === 'wye') return (wyeLegLengthMm(main.diameterMm ?? main.widthMm) + this.diagonalLegMm(outlet, 51, false)) * Math.SQRT1_2;
    if (style === 'bullhead') return neck + outlet.widthMm / 2;
    return smoothYOutlet(main.widthMm, 1, outlet.widthMm, throatRatio, neck).a;
  }

  /**
   * The r/W a smooth Y's throats are made at for an outlet whose run's first
   * fitting is `roomMm` along it from the main's axis: the default (SMACNA
   * RE1's proportions), else the largest Auto route tries that leaves the
   * outlet's run room before that fitting (its flange a neck past the throat's
   * end, then an elbow's setback and neck), else the tightest.
   */
  smoothYRatioFor(main: DuctLeg, outlet: DuctLeg, roomMm: number): number {
    const need = (ratio: number) => this.smoothYReachMm(main, outlet, ratio) + this.elbowSetbackMm(outlet) + this.settings.elbowNeckMm;
    return SMOOTH_Y.autoRatios.find((ratio) => need(ratio) <= roomMm + 1e-6) ?? SMOOTH_Y.minRatio;
  }

  /**
   * Whether a smooth Y at `throatRatio` leaves an outlet's run what the realiser builds it with (realiseDesign's
   * `outletsFit`): its first leg past the outlet at least 150 mm, and before the fitting that ends it (`firstMm` from the
   * main's axis) an elbow's setback and neck; or, where the run goes straight to its terminal (`neckMm`), a collar
   * before the fitting down to the neck and the lead into the runout (endStraightMm).
   */
  smoothYOutletFits(main: DuctLeg, outlet: DuctLeg, throatRatio: number, firstMm: number, neckMm: number | null): boolean {
    const legMm = firstMm - this.smoothYReachMm(main, outlet, throatRatio);
    if (legMm < 150) return false;
    if (neckMm === null) return legMm >= this.elbowSetbackMm(outlet) + this.settings.elbowNeckMm - 1e-6;
    if (sameLeg(outlet, roundLeg(neckMm))) return true;
    return legMm - this.endStraightMm(outlet, neckMm) >= this.collarLengthMm('spin-in', outlet) + 100 - 1e-6;
  }

  /**
   * How far across from the main's axis a smooth Y's outlet is (mm), as ductBranches builds a Y made now: its throat's
   * centre and a neck past its bend, then a shallower outlet's transition (its leg keeps the main's depth).
   */
  smoothYReachMm(main: DuctLeg, outlet: DuctLeg, throatRatio: number): number {
    const neck = this.settings.elbowNeckMm;
    const leg: DuctLeg = { widthMm: outlet.widthMm, heightMm: main.heightMm };
    const transition = sameLeg(leg, outlet) ? 0 : 2 * neck + transitionSlopeMm(leg, outlet, this.settings.transitionTaperDeg);
    return smoothYOutlet(main.widthMm, 1, outlet.widthMm, throatRatio, neck).c + transition;
  }

  /**
   * One leg of a smooth Y carrying `outletAirflowM3h` of the main's, at
   * `throatRatio`: its bend at its outlet's width and the main's depth, a
   * shallower outlet's transition, and its loss (the change of speed into it,
   * its bend at its own radius, the transition), as the planner builds it and
   * the pressure reads it.
   */
  private smoothYOutlet(main: DuctLeg, mainAirflowM3h: number, outlet: DuctLeg, outletAirflowM3h: number, throatRatio: number): CostLoss {
    const neck = this.settings.elbowNeckMm;
    const leg: DuctLeg = { widthMm: outlet.widthMm, heightMm: main.heightMm };
    const slope = sameLeg(leg, outlet) ? null : transitionSlopeMm(leg, outlet, this.settings.transitionTaperDeg);
    const radius = (throatRatio + 0.5) * outlet.widthMm;
    const developed = radius * (Math.PI / 2) + 2 * neck;
    return {
      cost: fittingCost(leg, developed, this.costContext) + (slope !== null ? fittingCost(leg, 2 * neck + slope, this.costContext) : 0),
      loss: dividedFlowOutletLossPa({ inlet: main, leg, outlet, radiusRatio: throatRatio + 0.5, angleDeg: 90, transitionSlopeMm: slope }, mainAirflowM3h, outletAirflowM3h),
    };
  }

  /**
   * An all-flex branch off a main of section `main`, leaving its centreline
   * at `centre` along `out` (local frame): whether its runout — from the end
   * of the collar and damper stub into the terminal's spigot — bends within
   * limits, is short enough and runs clear, exactly as the realiser lays it.
   */
  stubRunoutFits(centre: Point2D, out: Point2D, main: DuctLeg, style: DuctTapStyle, terminal: TerminalCtx, bottomZ: number): boolean {
    const neck = roundLeg(terminal.neck);
    const stub = branchStubMm(this.settings) + Math.max(0, this.collarLengthMm(style, neck) - this.settings.tapCollarMm);
    const half = (main.diameterMm ?? main.widthMm) / 2;
    const offset = half + stub;
    const end = { x: centre.x + out.x * offset, y: centre.y + out.y * offset };
    return flexOk(flexFit(this.ctx, end, out, bottomZ, terminal), terminal, this.settings) && flexClear(this.ctx, end, out, bottomZ, terminal)
      && runoutStaysOut(this.ctx, centre, out, end, bottomZ, terminal, half + this.insulationMm);
  }

  /** Collar length of a take-off style for a branch. */
  collarLengthMm(style: DuctTapStyle, branch: DuctLeg, tap?: Pick<DuctTapStart, 'radiusRatio' | 'tee' | 'vcd'>): number {
    const s = this.settings;
    if (isRoundMainTapStyle(style)) return roundMainTapGeometry(style, branch.diameterMm ?? branch.widthMm, s).collarLengthMm;
    if (style === 'conical') return Math.max(s.tapCollarMm, s.conicalFlareMm + 100);
    if (style === 'shoe-45') return Math.max(s.tapCollarMm, Math.max(102, branch.widthMm / 4) + 50);
    if (style === 'radius') return radiusCollarMm(tap ?? {}, branch, s);
    return s.tapCollarMm;
  }

  /** A take-off: its collar and damper, and the loss from the main into the branch (damper wide open included). */
  tee(style: DuctTapStyle, branch: DuctLeg, branchAirflowM3h: number, main: DuctLeg, mainAirflowM3h: number, damper = true): CostLoss {
    const collar = this.collarLengthMm(style, branch);
    const damperPart = damper
      ? damperCost(branch, this.settings) + fittingCost(branch, this.settings.vcdLengthMm, this.costContext)
      : 0;
    const vb = velocityMs(branch, branchAirflowM3h);
    return {
      // A take-off wants a hanger near it on the main and at the branch start (support plan requirements).
      cost: fittingCost(branch, collar, this.costContext) + damperPart + this.settings.econHangerEach,
      loss: takeoffBranchLossPa(style, vb, velocityMs(main, mainAirflowM3h))
        + (damper ? FITTING_LOSS_COEFFICIENTS.damper * velocityPressurePa(vb) : 0),
    };
  }

  /** A spigot off a plenum box: collar, damper, entry from still air. */
  spigot(style: 'spin-in' | 'conical', branch: DuctLeg, airflowM3h: number): CostLoss {
    const collar = this.collarLengthMm(style, branch);
    const pvb = this.pv(branch, airflowM3h);
    return {
      cost: fittingCost(branch, collar, this.costContext) + damperCost(branch, this.settings) + fittingCost(branch, this.settings.vcdLengthMm, this.costContext)
        + 0.5 * this.settings.econHangerEach,
      loss: (FITTING_LOSS_COEFFICIENTS.takeoffPlenum + FITTING_LOSS_COEFFICIENTS.damper) * pvb,
    };
  }

  /** The main's straight-through loss past a take-off. */
  passage(main: DuctLeg, airflowInM3h: number, airflowOutM3h: number): number {
    return mainPassageLossPa(velocityMs(main, airflowOutM3h), velocityMs(main, airflowInM3h));
  }

  /** A split at the end of `main` into two outlets: its cost and each outlet's loss (a smooth Y at `throatRatio`). */
  split(
    style: DuctSplitStyle, main: DuctLeg, mainAirflowM3h: number, outlets: [{ leg: DuctLeg; airflowM3h: number }, { leg: DuctLeg; airflowM3h: number }],
    throatRatio: number = SMOOTH_Y.defaultRatio,
  ): { cost: number; losses: [number, number] } {
    if (style === 'y') {
      // A smooth Y: each outlet on its own bend, and the neck they share.
      const [a, b] = outlets.map((outlet) => this.smoothYOutlet(main, mainAirflowM3h, outlet.leg, outlet.airflowM3h, throatRatio)) as [CostLoss, CostLoss];
      return { cost: a.cost + b.cost + this.splitBaseCost(style, main, mainAirflowM3h), losses: [a.loss, b.loss] };
    }
    const vMain = velocityMs(main, mainAirflowM3h);
    const losses = outlets.map((outlet) => splitOutletLossPa(style, velocityMs(outlet.leg, outlet.airflowM3h), vMain)) as [number, number];
    let cost: number;
    if (style === 'wye') {
      const leg = wyeLegLengthMm(main.diameterMm ?? main.widthMm);
      cost = outlets.reduce((total, outlet) => total + fittingCost(main, leg + 51, this.costContext) * ((outlet.leg.widthMm + main.widthMm) / (2 * main.widthMm)), 0);
    } else {
      const depth = this.settings.elbowNeckMm + Math.max(...outlets.map((outlet) => outlet.leg.widthMm));
      cost = fittingCost(main, depth + main.widthMm, this.costContext);
    }
    return { cost: cost + this.settings.econHangerEach, losses };
  }

  /** One outlet of a split: its share of the fitting and its loss (a smooth Y's at `throatRatio`). */
  splitOutlet(style: DuctSplitStyle, main: DuctLeg, mainAirflowM3h: number, outlet: DuctLeg, outletAirflowM3h: number, throatRatio: number = SMOOTH_Y.defaultRatio): CostLoss {
    if (style === 'y') return this.smoothYOutlet(main, mainAirflowM3h, outlet, outletAirflowM3h, throatRatio);
    const loss = splitOutletLossPa(style, velocityMs(outlet, outletAirflowM3h), velocityMs(main, mainAirflowM3h));
    if (style === 'wye') {
      const leg = wyeLegLengthMm(main.diameterMm ?? main.widthMm);
      return { cost: fittingCost(main, leg + 51, this.costContext) * ((outlet.widthMm + main.widthMm) / (2 * main.widthMm)), loss };
    }
    // A bullhead: the box over the main, as deep as its outlets are wide (half each), with its vanes.
    return { cost: fittingCost(main, (this.settings.elbowNeckMm + outlet.widthMm + main.widthMm) / 2, this.costContext), loss };
  }

  /** The part of a split's cost that is not per outlet: its hanger, and a smooth Y's neck on the main's section. */
  splitBaseCost(style: DuctSplitStyle, main: DuctLeg, _mainAirflowM3h: number): number {
    return this.settings.econHangerEach + (style === 'y' ? fittingCost(main, this.settings.elbowNeckMm, this.costContext) : 0);
  }

  capCost(leg: DuctLeg): number {
    return fittingCost(leg, 50, this.costContext) + 0.5 * this.settings.econHangerEach;
  }

  /** A plenum box, by its sheet (the sides over its length and the two faces). */
  plenumCost(box: DuctLeg, lengthMm: number): number {
    return fittingCost(box, lengthMm + box.heightMm, this.costContext, 2) + this.settings.econHangerEach;
  }

  /** The planner's curve, so routing can reject invalid fits before pricing their bends. */
  flexRunoutCurve(start: Point2D, out: Point2D, terminal: TerminalCtx, bottomZ = this.ctx.bottomZ): DuctFlexGeometry & { radiusMm: number } {
    const worldStart = toWorld(this.ctx.frame, start);
    const direction = dirToWorld(this.ctx.frame, out);
    const curve = flexCurve(
      { ...worldStart, z: bottomZ + terminal.neck / 2 }, { ...direction, z: 0 },
      terminal.port.lip, portEntryDirection(terminal.port),
    );
    return { ...curve, radiusMm: curve.minBendRadiusMm };
  }

  /** Geometry and additional bend loss of the runout the fabrication planner draws. */
  flexRunout(start: Point2D, out: Point2D, terminal: TerminalCtx, airflowM3h = terminal.airflowM3h, bottomZ = this.ctx.bottomZ): { lengthMm: number; radiusMm: number; bendLossPa: number } {
    const curve = this.flexRunoutCurve(start, out, terminal, bottomZ);
    return {
      lengthMm: curve.lengthMm,
      radiusMm: curve.minBendRadiusMm,
      bendLossPa: flexBendLossPa(curve.points, terminal.neck, airflowM3h),
    };
  }

  /** With no curve information, explicitly fall back to straight-flex friction. */
  flex(neckMm: number, airflowM3h: number, lengthMm: number, bendLossPa = 0): CostLoss {
    return {
      cost: flexCost(neckMm, lengthMm, this.settings),
      loss: this.friction(roundLeg(neckMm), airflowM3h, lengthMm, 'flex') + bendLossPa,
    };
  }
}

/**
 * A model for the fitting geometry only (elbow reach, take-off windows,
 * transition lengths, collars): those read nothing but the settings, so no
 * terminals, obstacles or void are needed.
 */
export function geometryModel(settings: DuctDesignSettings, service: 'supply' | 'return', construction: DuctConstruction): SizingModel {
  const ctx = { settings, service, construction, maxHeightMm: Number.POSITIVE_INFINITY } as unknown as ServiceCtx;
  return new SizingModel(ctx, 'optimal', 1);
}

export function areaOf(leg: DuctLeg): number {
  return isRoundLeg(leg) ? (Math.PI * leg.diameterMm! * leg.diameterMm!) / 4e6 : (leg.widthMm * leg.heightMm) / 1e6;
}

export function sameLeg(a: DuctLeg, b: DuctLeg): boolean {
  return isRoundLeg(a) === isRoundLeg(b) && Math.abs(a.widthMm - b.widthMm) < 0.5 && Math.abs(a.heightMm - b.heightMm) < 0.5;
}

export function legLabel(leg: DuctLeg): string {
  return isRoundLeg(leg) ? `Ø${Math.round(leg.diameterMm!)}` : `${Math.round(leg.widthMm)}×${Math.round(leg.heightMm)}`;
}

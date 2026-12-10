/**
 * Pressure along each terminal's path through a duct system: friction in
 * every piece at the airflow it carries (the terminals downstream of it),
 * plus each fitting's loss coefficient × velocity pressure, plus the
 * terminal's own drop. The largest path is the index path; supply + return
 * index paths are the external static pressure the unit's fan must deliver.
 * The gap between a path and the index path is what its damper throttles to
 * balance.
 *
 * Friction is the Darcy–Weisbach model in ductSizing.ts. The fitting losses
 * respond to size and flow, so an optimiser can trade them:
 *  - a take-off's branch passage by the Idelchik form ζ = A′·[1 + r² − 2r·cos α]
 *    on the main's (combined) velocity pressure, r = v_branch / v_main, α the
 *    angle the branch leaves at, A′ by fitting type;
 *  - the main's straight-through passage at each take-off, ζ = 0.4·(1 − v_s/v_c)²;
 *  - elbows by R/W (R/D) and angle; transitions by their included angle.
 * The coefficients are practice values (Idelchik's forms, calibrated to the
 * usual ASHRAE Duct Fitting Database order), not transcribed from either; the
 * result is an estimate for checking and optimising the fan duty, not a
 * certified calculation.
 */
import type { DuctElbow, DuctFabricationPlan, DuctPiece } from './ductFabricationPlanner';
import { ductLegs } from './ductGeometry';
import { RADIUS_TAKEOFF, radiusTakeoffRatio } from './ductRadiusTakeoff';
import type { DuctDesignSettings } from './ductSettings';
import { frictionPaPerM, velocityMs, velocityPressurePa } from './ductSizing';
import { splitAngleOf, type DuctLeg, type DuctPoint3, type DuctService, type DuctSplitAngle, type DuctSplitStyle, type DuctTapStyle } from './ductTypes';

/** Loss coefficients (on the velocity pressure of the section named). Practice. */
export const FITTING_LOSS_COEFFICIENTS = {
  /** Flexible connector at the unit. */
  connector: 0.1,
  /** Radius elbow R/W 1.5 (rectangular) or gored R/D 1.5 (round). */
  elbowRadius: 0.2,
  /** Square elbow with turning vanes. */
  elbowVaned: 0.3,
  /** Offset (two bends). */
  offset: 0.3,
  /** Reducer / transition within the taper limits. */
  transition: 0.1,
  /** Spin-in take-off off a trunk side wall, on the branch velocity. */
  takeoffTrunk: 1.0,
  /** Spigot out of a plenum box (entry from still air), on the branch velocity. */
  takeoffPlenum: 0.7,
  /** Volume damper, wide open. */
  damper: 0.2,
  /** Curtain fire damper, type B (the curtain out of the airstream), open. */
  fireDamper: 0.12,
  /** Duct into a plenum box: the velocity pressure is lost. */
  plenumEntry: 1.0,
  /** Y split, on each outlet's velocity. */
  split: 0.3,
  /** Y junction (outlets at 45°): the Y's 0.3 × 0.6, the 45° elbow-angle factor (practice estimate). */
  splitY45: 0.18,
  /** Bullhead tee with turning vanes, on each outlet's velocity. */
  bullhead: 0.5,
  /** Square-to-round, over the transition's own loss. */
  shapeChange: 0.05,
  /** Rectangular splitter sound attenuator on the duct velocity (practice estimate: ~40 Pa at 6 m/s; the supplier's data rules). */
  attenuatorSplitter: 1.5,
  /** Round podded sound attenuator on the duct velocity (practice estimate; the supplier's data rules). */
  attenuatorPodded: 0.5,
} as const;

/** Idelchik's A′ by take-off type (practice): C_branch ≈ 2A′ at equal velocities for a 90° branch. */
export const TAKEOFF_A_PRIME: Record<DuctTapStyle, number> = {
  straight: 0.55,
  'round-tee': 0.55,
  'spin-in': 0.5,
  conical: 0.4,
  'round-conical': 0.4,
  'shoe-45': 0.35,
  // Against ASHRAE 5-22 at r/W 1.0: the table's C ≈ 0.5 at equal velocities, within about 0.2 for Vb/Vc 0.6 to 1.6.
  radius: 0.25,
  'round-lateral': 0.6,
};

/**
 * A radius take-off's A′ by r/W: published at 1.0 only; the rest is practice, up to the shoe's at the tightest (which
 * has a shoe's room) and a little under it past RE1's proportions.
 */
export function radiusTakeoffAPrime(radiusRatio?: number): number {
  const ratio = radiusTakeoffRatio(radiusRatio);
  const points: Array<[number, number]> = [[RADIUS_TAKEOFF.minRatio, TAKEOFF_A_PRIME['shoe-45']], [1, TAKEOFF_A_PRIME.radius], [RADIUS_TAKEOFF.maxRatio, 0.23]];
  const upper = points.findIndex(([x]) => ratio <= x);
  if (upper <= 0) return points[0]![1];
  const [x1, y1] = points[upper - 1]!;
  const [x2, y2] = points[upper]!;
  return y1 + ((ratio - x1) / (x2 - x1)) * (y2 - y1);
}

/** The angle a take-off's branch leaves the main at (deg). */
export function takeoffAngleDeg(style: DuctTapStyle): number {
  return style === 'round-lateral' ? 45 : 90;
}

/**
 * Loss (Pa) from the main into a branch: ζ = A′·[1 + r² − 2r·cos α] on the
 * main's velocity pressure (Idelchik form, practice).
 */
export function takeoffBranchLossPa(style: DuctTapStyle | 'wye', branchVelocityMs: number, mainVelocityMs: number, radiusRatio?: number): number {
  if (mainVelocityMs <= 1e-9) return FITTING_LOSS_COEFFICIENTS.takeoffTrunk * velocityPressurePa(branchVelocityMs);
  const r = branchVelocityMs / mainVelocityMs;
  const aPrime = style === 'wye' ? 0.6 : style === 'radius' ? radiusTakeoffAPrime(radiusRatio) : TAKEOFF_A_PRIME[style];
  const alpha = ((style === 'wye' ? 45 : takeoffAngleDeg(style)) * Math.PI) / 180;
  const zeta = aPrime * Math.max(0, 1 + r * r - 2 * r * Math.cos(alpha));
  return zeta * velocityPressurePa(mainVelocityMs);
}

/** Loss (Pa) in the main's straight-through passage at a take-off: ζ = 0.4·(1 − v_s/v_c)² on v_c (practice). */
export function mainPassageLossPa(downstreamVelocityMs: number, upstreamVelocityMs: number): number {
  if (upstreamVelocityMs <= 1e-9) return 0;
  const ratio = Math.min(1, downstreamVelocityMs / upstreamVelocityMs);
  return 0.4 * (1 - ratio) ** 2 * velocityPressurePa(upstreamVelocityMs);
}

/** Elbow coefficient by R/W (R/D) and angle (practice; square vaned 0.3). */
export function elbowCoefficient(style: DuctElbow['style'], radiusRatio: number, angleDeg: number): number {
  if (style === 'square-vaned') return FITTING_LOSS_COEFFICIENTS.elbowVaned * Math.min(1, angleDeg / 90);
  const points: Array<[number, number]> = [[0.5, 0.9], [0.75, 0.45], [1, 0.3], [1.5, 0.2], [2, 0.18]];
  const ratio = Math.max(points[0]![0], Math.min(points[points.length - 1]![0], radiusRatio));
  let k = points[points.length - 1]![1];
  for (let index = 1; index < points.length; index += 1) {
    const [x1, y1] = points[index - 1]!;
    const [x2, y2] = points[index]!;
    if (ratio <= x2) {
      k = y1 + ((ratio - x1) / (x2 - x1)) * (y2 - y1);
      break;
    }
  }
  // Gored (mitred-segment) elbows carry a little more than a smooth one; the angle scales the loss.
  return k * (style === 'gored' ? 1.15 : 1) * Math.pow(angleDeg / 90, 0.7);
}

/** Transition coefficient on the downstream velocity, by its included angle and sense (practice). */
export function transitionCoefficient(includedDeg: number, expanding: boolean): number {
  if (!expanding) return 0.05;
  return Math.min(1, 0.1 + 0.6 * Math.pow(Math.max(0, includedDeg) / 60, 1.5));
}

/** One leg of a divided-flow Y, as its loss reads it: the inlet, the leg's section and elbow, its transition to the outlet. */
export interface DividedFlowLegLoss {
  inlet: DuctLeg;
  leg: DuctLeg;
  outlet: DuctLeg;
  /** The leg's elbow: R/W on its own width, and its angle. */
  radiusRatio: number;
  angleDeg: number;
  /** Its transition's slope (mm), or null where the leg is its outlet's size. */
  transitionSlopeMm: number | null;
}

/**
 * A divided-flow Y's outlet loss (Pa), worked out from its own flow and area
 * ratios as its parts: where the splitter does not give the leg the inlet's
 * velocity (the air divides off the designed share) a sudden change — slower,
 * an expansion (Borda–Carnot, (1 − v_leg/v_in)² on the inlet's velocity
 * pressure), faster, a contraction (0.5·(1 − v_in/v_leg) on the leg's) — nil
 * at the designed share; the leg's radius elbow on its own velocity (by R/W
 * and angle); and its transition on the outlet's velocity.
 */
export function dividedFlowOutletLossPa(leg: DividedFlowLegLoss, inletAirflowM3h: number, outletAirflowM3h: number): number {
  if (outletAirflowM3h <= 0) return 0;
  const vIn = velocityMs(leg.inlet, inletAirflowM3h);
  const vLeg = velocityMs(leg.leg, outletAirflowM3h);
  const mismatch = vIn <= 1e-9 || vLeg <= 1e-9 ? 0
    : vLeg < vIn ? (1 - vLeg / vIn) ** 2 * velocityPressurePa(vIn)
      : 0.5 * (1 - vIn / vLeg) * velocityPressurePa(vLeg);
  const elbow = elbowCoefficient('radius', leg.radiusRatio, leg.angleDeg) * velocityPressurePa(vLeg);
  let transition = 0;
  if (leg.transitionSlopeMm !== null) {
    // Its included angle from the larger change across it: the width either side, the height on top of its flat bottom.
    const rise = Math.max(Math.abs(leg.outlet.widthMm - leg.leg.widthMm) / 2, Math.abs(leg.outlet.heightMm - leg.leg.heightMm));
    const includedDeg = (2 * Math.atan2(rise, Math.max(1, leg.transitionSlopeMm)) * 180) / Math.PI;
    const expanding = leg.outlet.widthMm * leg.outlet.heightMm > leg.leg.widthMm * leg.leg.heightMm + 0.5;
    transition = transitionCoefficient(includedDeg, expanding) * velocityPressurePa(velocityMs(leg.outlet, outletAirflowM3h));
  }
  return mismatch + elbow + transition;
}

/** Split outlet loss on the outlet velocity (practice); a Y junction's 45° outlets lose less than a Y split's. */
export function splitOutletLossPa(style: DuctSplitStyle, outletVelocityMs: number, mainVelocityMs: number, angleDeg: DuctSplitAngle = 90): number {
  if (style === 'wye') return takeoffBranchLossPa('wye', outletVelocityMs, mainVelocityMs);
  const coefficient = style === 'bullhead' ? FITTING_LOSS_COEFFICIENTS.bullhead
    : angleDeg === 45 ? FITTING_LOSS_COEFFICIENTS.splitY45 : FITTING_LOSS_COEFFICIENTS.split;
  return coefficient * velocityPressurePa(outletVelocityMs);
}

/**
 * Additional loss of the bends in a flexible runout, above the straight-flex
 * friction already charged against its full developed length.
 *
 * Reference: Thermaflex, Air Flow and Air Friction, p. 4, measured 90-degree
 * bend coefficients for 12-inch M-KC / S-LP-10 / S-TL: R/D 1, 2.5, 4 give
 * K 0.84, 0.85, 0.87. The published bend loss includes the bent section's
 * friction, so subtract that component rather than charging it twice.
 * https://www.thermaflex.net/wp-content/uploads/2016/03/Thermaflex-Air-Flow-and-Air-Friction-Brochure.pdf
 *
 * Using this reference for other products/diameters and scaling by angle are
 * engineering estimates, not manufacturer ratings for the project's flex.
 * Interpolate only within the measured R/D range; clamp outside it. Sum local
 * absolute turns, since opposite bends in an S-runout do not cancel losses.
 */
export function flexBendLossPa(points: readonly DuctPoint3[], diameterMm: number, airflowM3h: number): number {
  return bendLossOf(points, diameterMm, airflowM3h, Number.POSITIVE_INFINITY);
}

/** A bend that ends within this many diameters of a terminal's inlet sends the air in skewed (practice). */
export const INLET_BEND_DIAMETERS = 3;

/**
 * The loss of the bends a runout makes in its last INLET_BEND_DIAMETERS
 * diameters before the terminal's inlet: the price of turning into the inlet
 * rather than entering it straight (practice: ASHRAE and the terminal makers
 * note that a bend at a diffuser's inlet adds pressure drop and noise and
 * skews its throw). The router counts it once more, so an inlet faces its
 * duct where that costs about the same; reported pressure leaves it out.
 */
export function flexInletBendLossPa(points: readonly DuctPoint3[], diameterMm: number, airflowM3h: number): number {
  return bendLossOf(points, diameterMm, airflowM3h, INLET_BEND_DIAMETERS * diameterMm);
}

/** The runout's bend loss, from the bends within `fromEndMm` of its end (arc length). */
function bendLossOf(points: readonly DuctPoint3[], diameterMm: number, airflowM3h: number, fromEndMm: number): number {
  if (diameterMm <= 0 || airflowM3h <= 0) return 0;
  const section = { widthMm: diameterMm, heightMm: diameterMm, diameterMm };
  const velocityPressure = velocityPressurePa(velocityMs(section, airflowM3h));
  const frictionPerMm = frictionPaPerM(section, airflowM3h, 'flex') / 1000;
  const samples = points.filter((point, index) => index === 0
    || Math.hypot(point.x - points[index - 1]!.x, point.y - points[index - 1]!.y, point.z - points[index - 1]!.z) > 1e-6);
  // Arc length left to the end from each sample (only needed when the bends counted stop short of the start).
  const left = new Float64Array(samples.length);
  if (Number.isFinite(fromEndMm)) {
    for (let index = samples.length - 2; index >= 0; index -= 1) {
      const a = samples[index]!;
      const b = samples[index + 1]!;
      left[index] = left[index + 1]! + Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
    }
  }
  let loss = 0;
  for (let index = 1; index + 1 < samples.length; index += 1) {
    if (left[index]! > fromEndMm) continue;
    const a = samples[index - 1]!;
    const b = samples[index]!;
    const c = samples[index + 1]!;
    const u = { x: b.x - a.x, y: b.y - a.y, z: b.z - a.z };
    const v = { x: c.x - b.x, y: c.y - b.y, z: c.z - b.z };
    const cross = Math.hypot(u.y * v.z - u.z * v.y, u.z * v.x - u.x * v.z, u.x * v.y - u.y * v.x);
    const dot = u.x * v.x + u.y * v.y + u.z * v.z;
    const angle = Math.atan2(cross, dot);
    if (angle < 1e-9) continue;
    const radius = cross > 1e-9
      ? Math.hypot(c.x - a.x, c.y - a.y, c.z - a.z) * Math.hypot(u.x, u.y, u.z) * Math.hypot(v.x, v.y, v.z) / (2 * cross)
      : 0;
    const ratio = Math.max(1, Math.min(4, radius / diameterMm));
    const coefficient90 = ratio <= 2.5 ? 0.84 + (ratio - 1) * (0.01 / 1.5) : 0.85 + (ratio - 2.5) * (0.02 / 1.5);
    const bendLoss = coefficient90 * (angle / (Math.PI / 2)) * velocityPressure;
    loss += Math.max(0, bendLoss - frictionPerMm * radius * angle);
  }
  return loss;
}

export interface TerminalPressure {
  terminalId: string;
  runId: string;
  frictionPa: number;
  fittingsPa: number;
  terminalPa: number;
  totalPa: number;
}

export interface ServicePressure {
  service: DuctService;
  terminals: TerminalPressure[];
  /** The path the fan has to overcome. */
  indexTerminalId: string | null;
  indexPa: number;
  /** Pressure each terminal's damper throttles to match the index path (Pa). */
  throttlePa: Record<string, number>;
}

function sectionOf(piece: DuctPiece, atEnd = false): DuctLeg {
  // On shape transitions an absent end diameter means a rectangular outlet.
  const d = atEnd ? piece.endDiameterMm : piece.diameterMm;
  if (d !== undefined) {
    return { widthMm: d, heightMm: d, diameterMm: d };
  }
  return atEnd ? { widthMm: piece.endWidthMm, heightMm: piece.endHeightMm } : { widthMm: piece.widthMm, heightMm: piece.heightMm };
}

function coefficientOf(piece: DuctPiece, fromPlenum: boolean): number {
  const c = FITTING_LOSS_COEFFICIENTS;
  switch (piece.kind) {
    case 'connector': return c.connector;
    case 'elbow': {
      const elbow = piece.elbow;
      if (!elbow) return c.elbowRadius;
      const inPlane = elbow.inPlaneMm ?? piece.widthMm;
      return elbowCoefficient(elbow.style, inPlane > 0 ? elbow.centrelineRadiusMm / inPlane : 1, elbow.angleDeg);
    }
    case 'offset': return c.offset;
    case 'transition': {
      const info = piece.transition;
      const shapeChange = (piece.diameterMm === undefined) !== (piece.endDiameterMm === undefined) ? c.shapeChange : 0;
      if (!info) return c.transition + shapeChange;
      const expanding = info.widthSense === 'expanding' || info.heightSense === 'expanding';
      // Level pieces have a flat bottom, so the top angle is already the
      // entire height divergence. Riser transitions taper on both sides.
      const includedHeight = info.angleHeightDeg * (piece.vertical ? 2 : 1);
      return transitionCoefficient(Math.max(2 * info.angleWidthDeg, includedHeight), expanding) + shapeChange;
    }
    case 'takeoff': return fromPlenum ? c.takeoffPlenum : c.takeoffTrunk;
    case 'damper': return c.damper;
    case 'fire-damper': return c.fireDamper;
    case 'attenuator': return piece.attenuator?.type === 'podded' ? c.attenuatorPodded : c.attenuatorSplitter;
    case 'plenum': return c.plenumEntry;
    default: return 0;
  }
}

/** A run in a system's flow tree: where it leaves its parent, and the air it carries. */
export interface DuctFlowRun {
  plan: DuctFabricationPlan;
  parentId: string | null;
  /** Where on the parent this run leaves it (mm along the parent's path). */
  attachMm: number;
  /** The terminal at this run's end, if any. */
  terminalId: string | null;
  children: DuctFlowRun[];
  /** Airflow into the run: its terminal's and all its branches' (m³/h). */
  airflowM3h: number;
  /** Terminals it serves: its own and all its branches'. */
  terminals: number;
}

/** A system's runs as a tree, with the airflow at any station along any of them. */
export interface DuctFlowTree {
  runs: ReadonlyMap<string, DuctFlowRun>;
  /** Airflow in a run at a station: its own terminal's and the branches' leaving further on (m³/h). */
  flowAt: (run: DuctFlowRun, stationMm: number) => number;
  /** Terminals served at a station: its own and those of the branches leaving further on. */
  terminalsAt: (run: DuctFlowRun, stationMm: number) => number;
  /** Where its branches leave a run (mm along it, in order). */
  branchStations: (run: DuctFlowRun) => readonly number[];
}

/**
 * The flow tree of one service's system. `plans` are the system's runs (a run
 * from the unit collar and everything taken off it); `airflow` maps a terminal
 * id to its design airflow (m³/h). Throws on cyclic parent connections.
 */
export function buildDuctFlowTree(plans: readonly DuctFabricationPlan[], airflow: ReadonlyMap<string, number>): DuctFlowTree {
  const nodes = new Map<string, DuctFlowRun>();
  for (const plan of plans) {
    const start = plan.spec.start;
    const parentId = start.kind === 'tap' || start.kind === 'split-branch' || start.kind === 'spigot' ? start.parentRunId : null;
    const end = plan.spec.end;
    nodes.set(plan.elementId, { plan, parentId, attachMm: 0, terminalId: end.kind === 'terminal' ? end.terminalId : null, children: [], airflowM3h: 0, terminals: 0 });
  }
  for (const node of nodes.values()) {
    const parent = node.parentId ? nodes.get(node.parentId) : undefined;
    if (!parent) continue;
    parent.children.push(node);
    const start = node.plan.spec.start;
    const parentLegs = ductLegs(parent.plan.spec);
    const parentLength = parentLegs.reduce((total, leg) => total + leg.lengthMm, 0);
    if (start.kind === 'tap') {
      node.attachMm = parentLegs.slice(0, start.legIndex).reduce((total, leg) => total + leg.lengthMm, 0) + start.stationMm;
    } else {
      node.attachMm = parentLength;
    }
  }
  // Resolve leaves first: avoids recursion depth limits and detects corrupt
  // parent cycles, which otherwise make both walks run indefinitely.
  const remaining = new Map<DuctFlowRun, number>();
  const pending: DuctFlowRun[] = [];
  for (const node of nodes.values()) {
    node.airflowM3h = node.terminalId ? airflow.get(node.terminalId) ?? 0 : 0;
    node.terminals = node.terminalId ? 1 : 0;
    remaining.set(node, node.children.length);
    if (node.children.length === 0) pending.push(node);
  }
  for (let index = 0; index < pending.length; index += 1) {
    const node = pending[index]!;
    const parent = node.parentId ? nodes.get(node.parentId) : undefined;
    if (!parent) continue;
    parent.airflowM3h += node.airflowM3h;
    parent.terminals += node.terminals;
    const left = remaining.get(parent)! - 1;
    remaining.set(parent, left);
    if (left === 0) pending.push(parent);
  }
  if (pending.length !== nodes.size) throw new Error('Cannot calculate duct pressure: cyclic run connections.');
  const flowStations = new Map<DuctFlowRun, { stations: number[]; suffixFlows: number[]; suffixTerminals: number[] }>();
  for (const node of nodes.values()) {
    const children = [...node.children].sort((a, b) => a.attachMm - b.attachMm);
    const suffixFlows = new Array<number>(children.length + 1).fill(0);
    const suffixTerminals = new Array<number>(children.length + 1).fill(0);
    for (let index = children.length - 1; index >= 0; index -= 1) {
      suffixFlows[index] = suffixFlows[index + 1]! + children[index]!.airflowM3h;
      suffixTerminals[index] = suffixTerminals[index + 1]! + children[index]!.terminals;
    }
    flowStations.set(node, { stations: children.map((child) => child.attachMm), suffixFlows, suffixTerminals });
  }
  /** The first branch leaving after a station. */
  const firstAfter = (stations: readonly number[], station: number): number => {
    let low = 0;
    let high = stations.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (stations[mid]! <= station + 1e-6) low = mid + 1;
      else high = mid;
    }
    return low;
  };
  return {
    runs: nodes,
    flowAt: (node, station) => {
      const { stations, suffixFlows } = flowStations.get(node)!;
      return (node.terminalId ? airflow.get(node.terminalId) ?? 0 : 0) + suffixFlows[firstAfter(stations, station)]!;
    },
    terminalsAt: (node, station) => {
      const { stations, suffixTerminals } = flowStations.get(node)!;
      return (node.terminalId ? 1 : 0) + suffixTerminals[firstAfter(stations, station)]!;
    },
    branchStations: (node) => flowStations.get(node)!.stations,
  };
}

/** The section of a run at a station along its path (the piece covering it). */
function sectionAtStation(run: DuctFlowRun, station: number): DuctLeg | null {
  const piece = run.plan.pieces.find((candidate) => candidate.kind !== 'flex' && candidate.kind !== 'split'
    && candidate.stationStartMm <= station + 1e-6 && candidate.stationEndMm >= station - 1e-6);
  return piece ? sectionOf(piece) : null;
}

/** Velocity in the parent main just upstream of where `run` leaves it (the combined flow). */
function mainVelocityAt(tree: DuctFlowTree, run: DuctFlowRun): number {
  const parent = run.parentId ? tree.runs.get(run.parentId) : undefined;
  if (!parent) return 0;
  const flow = tree.flowAt(parent, run.attachMm - 1);
  const section = run.plan.spec.start.kind === 'split-branch'
    ? (() => { const last = parent.plan.spec.legs[parent.plan.spec.legs.length - 1]; return last ?? null; })()
    : sectionAtStation(parent, run.attachMm);
  return section ? velocityMs(section, flow) : 0;
}

/** The main's straight-through loss where take-off `passed` leaves `run` (Pa). */
function passageLossPa(tree: DuctFlowTree, run: DuctFlowRun, passed: DuctFlowRun): number {
  const section = sectionAtStation(run, passed.attachMm);
  if (!section) return 0;
  return mainPassageLossPa(velocityMs(section, tree.flowAt(run, passed.attachMm + 1)), velocityMs(section, tree.flowAt(run, passed.attachMm - 1)));
}

/** The loss into split outlet `child` at the end of `run` (Pa). Splits have zero station length and all flow leaves there. */
function splitLossPa(tree: DuctFlowTree, run: DuctFlowRun, piece: DuctPiece, child: DuctFlowRun): number {
  const first = child.plan.pieces[0];
  const style = piece.split?.style ?? (run.plan.spec.end.kind === 'split' ? run.plan.spec.end.style : 'y');
  const angle = piece.split?.angleDeg ?? splitAngleOf(run.plan.spec.end);
  const last = run.plan.spec.legs[run.plan.spec.legs.length - 1];
  const combinedFlow = tree.flowAt(run, piece.stationStartMm - 1e-3);
  if (!first || child.airflowM3h <= 0) return 0;
  // A divided-flow Y or a smooth Y: its leg's own parts at the airflows it carries (the change of speed into it, its bend
  // at its own radius, a transition to its outlet).
  const start = child.plan.spec.start;
  const parts = piece.split ? piece.split.share !== null || (piece.split.throatRatio ?? null) !== null : false;
  const branch = parts && start.kind === 'split-branch' ? piece.split?.branches.find((candidate) => candidate.side === start.side) : undefined;
  if (branch?.elbow && last) {
    return dividedFlowOutletLossPa({
      inlet: last, leg: branch.leg, outlet: branch.section, radiusRatio: branch.elbow.centrelineRadiusMm / Math.max(1, branch.leg.widthMm),
      angleDeg: angle, transitionSlopeMm: branch.transition?.slopeMm ?? null,
    }, combinedFlow, child.airflowM3h);
  }
  return splitOutletLossPa(style, velocityMs(sectionOf(first), child.airflowM3h), last ? velocityMs(last, combinedFlow) : 0, angle);
}

/**
 * A piece's loss from its start up to `endMm` (a path that leaves the run
 * part-way along it stops there), added to `total`: friction over the
 * developed length at the airflow of each stretch between take-offs, and the
 * piece's own fitting loss at the airflow it carries.
 */
function addPieceLoss(
  tree: DuctFlowTree,
  run: DuctFlowRun,
  piece: DuctPiece,
  endMm: number,
  service: DuctService,
  total: { friction: number; fittings: number },
): void {
  const fromPlenum = run.plan.spec.start.kind === 'spigot';
  const span = piece.stationEndMm - piece.stationStartMm;
  const section = sectionOf(piece);
  // A fabricated straight can span several take-offs. Integrate each
  // constant-flow interval instead of assigning its midpoint flow to all
  // of it, and use developed length for elbows and offsets.
  const stations = [piece.stationStartMm, ...tree.branchStations(run)
    .filter((station) => station > piece.stationStartMm && station < endMm), endMm];
  for (let index = 1; index < stations.length; index += 1) {
    const from = stations[index - 1]!;
    const to = stations[index]!;
    if (to <= from || span <= 0) continue;
    const segmentFlow = tree.flowAt(run, (from + to) / 2);
    if (segmentFlow <= 0) continue;
    const developedLength = piece.lengthMm * (to - from) / span;
    total.friction += frictionPaPerM(section, segmentFlow, piece.kind === 'flex' ? 'flex' : 'galvanised') * (developedLength / 1000);
  }
  const flow = tree.flowAt(run, (piece.stationStartMm + endMm) / 2);
  if (flow <= 0) return;
  if (piece.kind === 'flex' && piece.flex) {
    total.fittings += flexBendLossPa(piece.flex.points, piece.diameterMm ?? piece.widthMm, flow);
    return;
  }
  if (piece.kind === 'takeoff' && !fromPlenum && run.plan.spec.start.kind === 'tap') {
    const tap = run.plan.spec.start;
    total.fittings += takeoffBranchLossPa(tap.style, velocityMs(section, flow), mainVelocityAt(tree, run), tap.radiusRatio);
    return;
  }
  const coefficient = coefficientOf(piece, fromPlenum);
  if (coefficient > 0) {
    // The return path is stored from unit to terminal but air flows back
    // to the unit. Plenum entry loses the inlet duct's velocity pressure.
    const reference = piece.kind === 'transition' ? sectionOf(piece, service === 'supply')
      : piece.kind === 'plenum' ? run.plan.spec.legs[piece.legIndex] ?? section : section;
    total.fittings += coefficient * velocityPressurePa(velocityMs(reference, flow));
  }
}

/** One piece's own figures, for reading off a segment (the sums systemPressure takes along a path). */
export interface DuctPieceLoss {
  /** Airflow just inside its start, at its middle and just inside its end (m³/h). */
  flowStartM3h: number;
  flowM3h: number;
  flowEndM3h: number;
  /** Friction over its developed length at the airflow it carries (Pa). */
  frictionPa: number;
  /** Its own fitting loss (a split: its worst outlet) (Pa). */
  fittingsPa: number;
  /** The main's straight-through loss at the take-offs leaving along it (Pa). */
  passagePa: number;
  /** Terminals served at its start. */
  terminals: number;
}

/** Each piece's own loss along a run of the tree (null when the run is not in it). */
export function ductRunPieceLosses(tree: DuctFlowTree, runId: string, service: DuctService): DuctPieceLoss[] | null {
  const run = tree.runs.get(runId);
  if (!run) return null;
  return run.plan.pieces.map((piece) => {
    const total = { friction: 0, fittings: 0 };
    let passage = 0;
    if (piece.kind === 'split') {
      for (const child of run.children) {
        if (child.plan.spec.start.kind === 'split-branch') total.fittings = Math.max(total.fittings, splitLossPa(tree, run, piece, child));
      }
    } else {
      addPieceLoss(tree, run, piece, piece.stationEndMm, service, total);
      for (const passed of run.children) {
        if (passed.plan.spec.start.kind !== 'tap' || passed.attachMm < piece.stationStartMm - 1e-6 || passed.attachMm >= piece.stationEndMm - 1e-6) continue;
        passage += passageLossPa(tree, run, passed);
      }
    }
    const from = piece.stationStartMm;
    const to = piece.stationEndMm;
    // A piece with no length (a split, a cap) carries what reaches it.
    const inside = to - from > 1 ? 0.5 : -0.5;
    return {
      flowStartM3h: tree.flowAt(run, from + inside),
      flowM3h: tree.flowAt(run, to - from > 1 ? (from + to) / 2 : from - 0.5),
      flowEndM3h: tree.flowAt(run, to - from > 1 ? to - 0.5 : from - 0.5),
      frictionPa: total.friction,
      fittingsPa: total.fittings,
      passagePa: passage,
      terminals: tree.terminalsAt(run, from + inside),
    };
  });
}

/**
 * Every terminal path of one service's system. `plans` are the system's runs
 * (a run from the unit collar and everything taken off it); `airflow` maps a
 * terminal id to its design airflow (m³/h). `terminalDropPa` gives a
 * terminal's own drop at its airflow (a filter grille's media included);
 * without it, or where it returns null, the service's placeholder drop is used.
 */
export function systemPressure(
  plans: readonly DuctFabricationPlan[],
  airflow: ReadonlyMap<string, number>,
  settings: Pick<DuctDesignSettings, 'autoDiffuserDropPa' | 'autoGrilleDropPa'>,
  service: DuctService,
  terminalDropPa?: (terminalId: string, airflowM3h: number) => number | null,
): ServicePressure {
  const tree = buildDuctFlowTree(plans, airflow);
  const nodes = tree.runs;

  const pressureCache = new Map<DuctFlowRun, Map<DuctFlowRun | null, { friction: number; fittings: number }>>();
  /** Friction and fittings in `node` from its start up to `limitMm`; `child` = the run the path leaves by. */
  const along = (node: DuctFlowRun, limitMm: number, child: DuctFlowRun | null): { friction: number; fittings: number } => {
    const cached = pressureCache.get(node)?.get(child);
    if (cached) return cached;
    const total = { friction: 0, fittings: 0 };
    // The main's straight-through passage at every take-off this path passes.
    for (const passed of node.children) {
      if (passed === child || passed.plan.spec.start.kind !== 'tap' || passed.attachMm >= limitMm - 1e-6) continue;
      total.fittings += passageLossPa(tree, node, passed);
    }
    for (const piece of node.plan.pieces) {
      // Splits have zero station length and all flow leaves at that station.
      // Account for them before sampling flow downstream of the outlets.
      if (piece.kind === 'split') {
        if (!child || child.plan.spec.start.kind !== 'split-branch' || piece.stationStartMm > limitMm + 1e-6) continue;
        total.fittings += splitLossPa(tree, node, piece, child);
        continue;
      }
      if (piece.stationStartMm >= limitMm - 1e-6) continue;
      addPieceLoss(tree, node, piece, Math.min(piece.stationEndMm, limitMm), service, total);
    }
    const result = { friction: total.friction, fittings: total.fittings };
    let cache = pressureCache.get(node);
    if (!cache) {
      cache = new Map();
      pressureCache.set(node, cache);
    }
    cache.set(child, result);
    return result;
  };

  const terminals: TerminalPressure[] = [];
  const serviceDrop = service === 'return' ? settings.autoGrilleDropPa : settings.autoDiffuserDropPa;
  for (const node of nodes.values()) {
    if (!node.terminalId) continue;
    const terminalDrop = terminalDropPa?.(node.terminalId, airflow.get(node.terminalId) ?? 0) ?? serviceDrop;
    let friction = 0;
    let fittings = 0;
    let current: DuctFlowRun | undefined = node;
    let child: DuctFlowRun | null = null;
    let limit = Number.POSITIVE_INFINITY;
    while (current) {
      const part = along(current, limit, child);
      friction += part.friction;
      fittings += part.fittings;
      child = current;
      limit = current.attachMm;
      current = current.parentId ? nodes.get(current.parentId) : undefined;
    }
    terminals.push({
      terminalId: node.terminalId, runId: node.plan.elementId,
      frictionPa: friction, fittingsPa: fittings, terminalPa: terminalDrop, totalPa: friction + fittings + terminalDrop,
    });
  }
  const index = terminals.reduce<TerminalPressure | null>((best, entry) => (!best || entry.totalPa > best.totalPa ? entry : best), null);
  const throttlePa: Record<string, number> = {};
  for (const entry of terminals) throttlePa[entry.terminalId] = index ? index.totalPa - entry.totalPa : 0;
  return { service, terminals, indexTerminalId: index?.terminalId ?? null, indexPa: index?.totalPa ?? 0, throttlePa };
}

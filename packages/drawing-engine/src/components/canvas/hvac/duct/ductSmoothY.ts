/**
 * The smooth Y: a rectangular run's end split into two outlets that leave square to it, each on its own L bend (SMACNA
 * Fig. 2-5 Type 1, the Y with curved heels).
 *
 * - A bend's throat (inner bend) continues the run's side wall at radius r = (r/W) × W, W its outlet's width.
 * - Its heel (outer bend) is the throat offset by the outlet's width, R = r + W (SMACNA Fig. 2-2 RE5: R2 = R1 + W2), and
 *   ends on the outlet's far wall.
 * - The two heels meet at the crotch:
 *   - outlets together at least as wide as the run: each heel about its throat's centre (a radius elbow at its outlet's
 *     width), the crotch where the two heels cross;
 *   - narrower: each leg takes its part of the run (in its outlet's share of the two widths) and widens to its outlet in
 *     its bend (RE5's dual radius: the heel's centre moved by the change), the heels starting together on the split line.
 * - With one outlet, the other half of the run's end is capped across where the bends start.
 * - Its outlets' flanges sit a neck past the throats' ends, where a plain Y's always did; a leg's outlet depends on its
 *   own throat only, so adding the second branch never moves the first.
 *
 * One shape, in the frame of the run's end: `a` along the run past its end, `c` across it toward side +1 (the leg
 * frame's n = (−d.y, d.x)). The plan, the 3D shell, the sheet, the clash body, the card's sketch and the loss all read
 * it, so the views cannot disagree.
 */
import type { Point2D } from '../../../../types';

import type { DuctSide } from './ductTypes';

export const SMOOTH_Y = {
  /** SMACNA RE1's proportions (centreline R = 3W/2): the engine's elbow default, and the Y's. */
  defaultRatio: 1,
  minRatio: 0.25,
  maxRatio: 1.5,
  /** Under this the bend's centreline ratio is under 1: the tight throat SMACNA allows up to 5 m/s (Fig. 2-2 RE1). */
  tightBelowRatio: 0.5,
  /** The ratios Auto route tries, the default first, tighter where the room before an outlet's first fitting runs out. */
  autoRatios: [1, 0.75, 0.5, 0.25] as const,
} as const;

/** A point in the Y's frame (mm): `a` along the run past its end, `c` across it toward side +1. */
export interface SmoothYPoint {
  a: number;
  c: number;
}

export interface SmoothYLeg {
  side: DuctSide;
  /** Its outlet's width, W. */
  widthMm: number;
  /** Its part of the run where its bend starts: its outlet's width where the outlets fill the run, else its share. */
  inletWidthMm: number;
  /** r: the throat's radius. */
  throatMm: number;
  /** R = r + W: the heel's radius. */
  heelMm: number;
  /** The throat's centre, on the line its bend starts on (a = neck). */
  throatCentre: SmoothYPoint;
  /** The heel's centre: the throat's where the outlets fill the run, else moved toward the run's axis by the change. */
  heelCentre: SmoothYPoint;
  /** Where its heel starts (radians from its bend's start): at the crotch; 0 where the heels start together. */
  heelStartRad: number;
  /** Its outlet's flange: the middle of its face, a neck past the throat's end, square to `c`. */
  outlet: SmoothYPoint;
}

export interface SmoothYShape {
  mainWidthMm: number;
  neckMm: number;
  /** r/W, on each leg's own outlet width. */
  throatRatio: number;
  /** The legs present, side +1 first. */
  legs: SmoothYLeg[];
  /** Where the heels meet (null with one leg). */
  crotch: SmoothYPoint | null;
  /** The outlets together are at least as wide as the run: each heel is about its throat's centre. */
  fills: boolean;
  /** How far past the run's end it reaches: its farthest far wall. */
  reachMm: number;
}

/** A Y's r/W within what is made; absent, a plain Y's as it always was: the project's elbow centreline ratio less a half. */
export function smoothYThroatRatio(stored: number | undefined, elbowCentrelineRatio: number): number {
  if (stored !== undefined && Number.isFinite(stored)) return Math.min(SMOOTH_Y.maxRatio, Math.max(SMOOTH_Y.minRatio, stored));
  return Math.max(0, Math.max(0.5, elbowCentrelineRatio) - 0.5);
}

/** A ratio as the drawing says it: 1.0, 0.75. */
export function formatThroatRatio(ratio: number): string {
  return ratio.toFixed(Math.abs(ratio * 10 - Math.round(ratio * 10)) < 1e-9 ? 1 : 2);
}

/** A leg's outlet flange in the Y's frame: a neck past the end of its throat, which depends on nothing else. */
export function smoothYOutlet(mainWidthMm: number, side: DuctSide, widthMm: number, throatRatio: number, neckMm: number): SmoothYPoint {
  const r = throatRatio * widthMm;
  return { a: neckMm + r + widthMm / 2, c: side * (mainWidthMm / 2 + r + neckMm) };
}

/**
 * The upper crossing (a > the bends' start) of two heels, `skin` outside their clear radii; null where they do not
 * cross (an outlet wider than the run: not made).
 */
function heelCrossing(p: SmoothYLeg, m: SmoothYLeg, neckMm: number, skinMm: number): SmoothYPoint | null {
  const rp = p.heelMm + skinMm;
  const rm = m.heelMm + skinMm;
  const span = p.heelCentre.c - m.heelCentre.c;
  if (span <= 1e-9) return null;
  if (span > rp + rm + 1e-6 || span < Math.abs(rp - rm) - 1e-6) return null;
  const fromP = (span * span + rp * rp - rm * rm) / (2 * span);
  return { a: neckMm + Math.sqrt(Math.max(0, rp * rp - fromP * fromP)), c: p.heelCentre.c - fromP };
}

/** The angle (from its bend's start) at which a leg's heel, `radius` about its centre, passes through `point`. */
function heelAngleAt(leg: SmoothYLeg, radius: number, point: SmoothYPoint, neckMm: number): number {
  const angle = Math.atan2(point.a - neckMm, leg.side * (leg.heelCentre.c - point.c));
  return Math.min(Math.PI / 2, Math.max(0, angle));
}

/**
 * The smooth Y on a run `mainWidthMm` wide for the outlets present (each at least 1 mm), at `throatRatio` (r/W) and with
 * a straight `neckMm` before its bends.
 */
export function smoothYShape(mainWidthMm: number, outlets: ReadonlyArray<{ side: DuctSide; widthMm: number }>, throatRatio: number, neckMm: number): SmoothYShape {
  const present = ([1, -1] as const).map((side) => outlets.find((outlet) => outlet.side === side)).filter((outlet): outlet is { side: DuctSide; widthMm: number } => Boolean(outlet));
  const together = present.reduce((sum, outlet) => sum + Math.max(1, outlet.widthMm), 0);
  const fills = present.length < 2 || together >= mainWidthMm - 1e-6;
  const legs = present.map((outlet): SmoothYLeg => {
    const widthMm = Math.max(1, outlet.widthMm);
    const throatMm = Math.max(0, throatRatio) * widthMm;
    const heelMm = throatMm + widthMm;
    const inletWidthMm = fills ? widthMm : (mainWidthMm * widthMm) / together;
    const throatCentre = { a: neckMm, c: outlet.side * (mainWidthMm / 2 + throatMm) };
    const heelCentre = { a: neckMm, c: throatCentre.c - outlet.side * Math.max(0, inletWidthMm - widthMm) };
    return {
      side: outlet.side, widthMm, inletWidthMm, throatMm, heelMm, throatCentre, heelCentre, heelStartRad: 0,
      outlet: smoothYOutlet(mainWidthMm, outlet.side, widthMm, throatRatio, neckMm),
    };
  });
  let crotch: SmoothYPoint | null = null;
  if (legs.length === 2) {
    const [p, m] = legs as [SmoothYLeg, SmoothYLeg];
    // (Outlets narrower than the run: the heels touch on the split line. Where they cannot meet, an outlet wider than
    // the run, the planner refuses the Y; the crotch is then put between their starts, so the drawing still closes.)
    crotch = heelCrossing(p, m, neckMm, 0)
      ?? { a: neckMm, c: ((p.heelCentre.c - p.heelMm) + (m.heelCentre.c + m.heelMm)) / 2 };
    p.heelStartRad = heelAngleAt(p, p.heelMm, crotch, neckMm);
    m.heelStartRad = heelAngleAt(m, m.heelMm, crotch, neckMm);
  }
  return {
    mainWidthMm, neckMm, throatRatio, legs, crotch, fills,
    reachMm: neckMm + Math.max(0, ...legs.map((leg) => leg.heelMm)),
  };
}

/** The shape's outline (plan), closed across the inlet; `open` lists the edges that are open faces (edge i: point i to i + 1). */
export interface SmoothYOutline {
  points: SmoothYPoint[];
  /** Open faces: the inlet (the closing edge, last to first) and each outlet's flange. */
  open: number[];
}

/**
 * The outline `skinMm` outside the clear shape (the sheet, or the sheet and the insulation): the run's walls, the
 * throats a skin tighter, the heels a skin wider and meeting where they cross so grown, each outlet's face a skin wider
 * each side. Arcs in `segments` steps per quarter.
 */
export function smoothYOutline(shape: SmoothYShape, skinMm = 0, segments = 24): SmoothYOutline {
  const { neckMm, mainWidthMm } = shape;
  const half = mainWidthMm / 2 + skinMm;
  const legOf = (side: DuctSide) => shape.legs.find((leg) => leg.side === side);
  const p = legOf(1);
  const m = legOf(-1);
  const crotch = p && m ? heelCrossing(p, m, neckMm, skinMm) ?? shape.crotch : null;
  const points: SmoothYPoint[] = [];
  const open: number[] = [];
  const throat = (leg: SmoothYLeg, from: number, to: number) => {
    const radius = Math.max(0, leg.throatMm - skinMm);
    for (let index = 0; index <= segments; index += 1) {
      const angle = from + ((to - from) * index) / segments;
      points.push({ a: neckMm + radius * Math.sin(angle), c: leg.throatCentre.c - leg.side * radius * Math.cos(angle) });
    }
  };
  const heel = (leg: SmoothYLeg, from: number, to: number) => {
    const radius = leg.heelMm + skinMm;
    const steps = Math.max(2, Math.ceil((segments * Math.abs(to - from)) / (Math.PI / 2)));
    for (let index = 0; index <= steps; index += 1) {
      const angle = from + ((to - from) * index) / steps;
      points.push({ a: neckMm + radius * Math.sin(angle), c: leg.heelCentre.c - leg.side * radius * Math.cos(angle) });
    }
  };
  /** Where a leg's heel starts on this outline: at the crotch, or (one leg) where the cap across the run meets it. */
  const heelFrom = (leg: SmoothYLeg) => {
    if (crotch) return heelAngleAt(leg, leg.heelMm + skinMm, crotch, neckMm);
    return Math.asin(Math.min(1, skinMm / (leg.heelMm + skinMm)));
  };
  /** The outlet's face: its near corner, then its far corner (the edge between them open). */
  const face = (leg: SmoothYLeg, near: boolean) => {
    const c = leg.throatCentre.c + leg.side * neckMm;
    const nearPoint = { a: neckMm + leg.throatMm - skinMm, c };
    const farPoint = { a: neckMm + leg.heelMm + skinMm, c };
    if (near) {
      points.push(nearPoint);
      open.push(points.length - 1);
      points.push(farPoint);
    } else {
      points.push(farPoint);
      open.push(points.length - 1);
      points.push(nearPoint);
    }
  };
  points.push({ a: 0, c: half });
  if (p) {
    throat(p, 0, Math.PI / 2);
    face(p, true);
    heel(p, Math.PI / 2, heelFrom(p));
  } else {
    // A capped half: the plate across the run's end where the bends start.
    points.push({ a: neckMm + skinMm, c: half });
  }
  if (m) {
    heel(m, heelFrom(m), Math.PI / 2);
    face(m, false);
    throat(m, Math.PI / 2, 0);
  } else {
    points.push({ a: neckMm + skinMm, c: -half });
  }
  points.push({ a: 0, c: -half });
  // Close the arcs' shared points (the crotch is on both heels), keeping the open edges' indices right.
  const kept: SmoothYPoint[] = [];
  const openKept: number[] = [];
  points.forEach((point, index) => {
    const before = kept[kept.length - 1];
    const same = before && Math.hypot(point.a - before.a, point.c - before.c) < 1e-6;
    if (!same) kept.push(point);
    if (open.includes(index)) openKept.push(kept.length - 1);
  });
  openKept.push(kept.length - 1);
  return { points: kept, open: openKept };
}

/** A capped half's plate in the Y's frame: across the run at `a`, from the run's wall (`fromC`) to `toC`. */
export interface SmoothYCapPlate {
  side: DuctSide;
  a: number;
  fromC: number;
  toC: number;
}

/**
 * The plate over each side with no branch yet, as the outline `skinMm` outside the clear shape draws it: across the run
 * where the bends start, from the run's wall to where the other leg's heel starts (to the axis when both are capped).
 */
export function smoothYCapPlates(shape: SmoothYShape, skinMm = 0): SmoothYCapPlate[] {
  const half = shape.mainWidthMm / 2 + skinMm;
  const plates: SmoothYCapPlate[] = [];
  for (const side of [1, -1] as const) {
    if (shape.legs.some((leg) => leg.side === side)) continue;
    const other = shape.legs.find((leg) => leg.side === -side);
    // (The other leg's heel meets the plate's line where the outline starts it: heelFrom, one leg.)
    const toC = other ? other.heelCentre.c - other.side * Math.sqrt(Math.max(0, (other.heelMm + skinMm) ** 2 - skinMm ** 2)) : 0;
    // An outlet wider than the run leaves no plate on this side (the planner refuses that Y).
    if (side * (side * half - toC) > 1e-6) plates.push({ side, a: shape.neckMm + skinMm, fromC: side * half, toC });
  }
  return plates;
}

/** The clear plan area (mm²), across its inlet and outlet faces. */
export function smoothYPlanAreaMm2(shape: SmoothYShape): number {
  const { points } = smoothYOutline(shape, 0, 48);
  let twice = 0;
  points.forEach((point, index) => {
    const next = points[(index + 1) % points.length]!;
    twice += point.c * next.a - next.c * point.a;
  });
  return Math.abs(twice) / 2;
}

/** The length of its cheeks (mm): every edge of the clear outline that is not an open face. */
export function smoothYCheekLengthMm(shape: SmoothYShape): number {
  const { points, open } = smoothYOutline(shape, 0, 48);
  return points.reduce((sum, point, index) => {
    if (open.includes(index)) return sum;
    const next = points[(index + 1) % points.length]!;
    return sum + Math.hypot(next.a - point.a, next.c - point.c);
  }, 0);
}

/**
 * Sections across each leg's sweep, `skinMm` outside the clear shape: its throat and its heel at the same angle from
 * its bend's start (radial where the heel is about the throat's centre), from the start to the outlet's line. The heel
 * runs on from the crotch to the bend's start inside the other leg: kept, a body larger than the sheet (a clash body).
 */
export function smoothYSections(shape: SmoothYShape, skinMm = 0, steps = 6): Array<{ side: DuctSide; inner: SmoothYPoint; outer: SmoothYPoint }[]> {
  return shape.legs.map((leg) => Array.from({ length: steps + 1 }, (_, index) => {
    const angle = (index / steps) * (Math.PI / 2);
    const throat = Math.max(0, leg.throatMm - skinMm);
    const heel = leg.heelMm + skinMm;
    return {
      side: leg.side,
      inner: { a: shape.neckMm + throat * Math.sin(angle), c: leg.throatCentre.c - leg.side * throat * Math.cos(angle) },
      outer: { a: shape.neckMm + heel * Math.sin(angle), c: leg.heelCentre.c - leg.side * heel * Math.cos(angle) },
    };
  }));
}

/** A point of the Y's frame in plan, for a run ending at `origin` heading `direction` (unit). */
export function smoothYToPlan(origin: Point2D, direction: Point2D, point: SmoothYPoint): Point2D {
  return { x: origin.x + direction.x * point.a - direction.y * point.c, y: origin.y + direction.y * point.a + direction.x * point.c };
}

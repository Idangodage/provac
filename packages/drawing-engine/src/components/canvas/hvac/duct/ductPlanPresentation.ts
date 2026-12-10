/**
 * Plan (2D) presentation of a fabrication plan, in world millimetres: piece
 * outlines (sections, elbows, transitions, take-offs, dampers, splits), flange
 * ticks at every joint, the hatched flexible connector, turning vanes, damper
 * blades, fire dampers and wall sleeves, piece marks and size tags. The same piece polygons drive geometric
 * picking, so what you click is what is drawn.
 */
import type { Point2D } from '../../../../types';

import { gaugeLabelForSheet } from './ductCatalog';
import type { DuctElbow, DuctFabricationPlan, DuctJointKind, DuctPiece } from './ductFabricationPlanner';
import { describeJoint } from './ductGauge';
import { add, dot, ductLegs, frameToPlan, perpToward, sampleArc, scale, squareElbowGeometry, sub, unit } from './ductGeometry';
import { outdoorShare } from './ductInsulation';
import { radiusTakeoffOutline, radiusTakeoffShape } from './ductRadiusTakeoff';
import { smoothYOutline, smoothYToPlan } from './ductSmoothY';
import type { DuctLeg } from './ductTypes';

/** In the centreline's points, lifts the pen (ductOverlayMarkup's pathData): a smooth Y's two legs branch from the run's axis. */
export const CENTRELINE_BREAK: Point2D = { x: Number.NaN, y: Number.NaN };

/** A smooth Y's plan outline, `skinMm` outside its clear shape (the sheet, or the sheet and the insulation). */
function smoothYPlanOutline(piece: DuctPiece, skinMm: number): Point2D[] {
  const split = piece.split!;
  return smoothYOutline(split.smooth!, skinMm).points.map((point) => smoothYToPlan(split.origin, split.direction, point));
}

/** A place the plan's tag layout (ductTagLayout.ts) may put a tag. */
export interface DuctTagAnchor {
  /** On the duct's centreline. */
  point: Point2D;
  /** The side the tag tries first (unit); the layout also tries the other. */
  normal: Point2D;
  /** Half the duct's width there, insulation included: the tag keeps clear of it (mm). */
  halfWidthMm: number;
  /** The length along the tag it may take (mm; null: no limit). */
  spanMm: number | null;
  angleDeg: number;
}

export interface DuctPlanTag {
  point: Point2D;
  angleDeg: number;
  text: string;
  /** The size alone ("Ø200", "600×300"), for a zoomed-out plan; null: no short form (left out there). */
  short?: string | null;
  /** Where the plan's tag layout may put it, best first (absent: at `point` only). */
  anchors?: DuctTagAnchor[];
  /** The section's area (mm²): bigger sections are labelled first. */
  areaMm2?: number;
}

export interface DuctPlanPresentation {
  id: string;
  service: 'supply' | 'return';
  status: 'ok' | 'error';
  /**
   * Closed outline per piece (for drawing and picking); `strokes`, its line where that is not closed all round: a radius
   * take-off is open at its foot and the run it is one with at its mouth, so the two read as one body.
   */
  piecePolygons: Array<{ mark: string; kind: DuctPiece['kind']; polygon: Point2D[]; strokes?: Point2D[][] }>;
  /** Flange ticks across the duct at joints. */
  jointTicks: Array<{ a: Point2D; b: Point2D; kind: DuctJointKind }>;
  /** Zig-zag inside the connector fabric band. */
  connectorHatch: Point2D[][];
  /** Turning vanes: quadratic curve start / control / end. */
  vanes: Point2D[][];
  /** Gored (round) elbow seams, throat to heel. */
  goreLines: Array<[Point2D, Point2D]>;
  /** Volume dampers: blade line and the locking quadrant outside the duct. */
  dampers: Array<{ blade: [Point2D, Point2D]; quadrant: Point2D }>;
  centreline: Point2D[];
  marks: Array<{ point: Point2D; text: string }>;
  /** One size / construction tag per distinct section. */
  tags: DuctPlanTag[];
  errorPoints: Point2D[];
  /** Where a warning applies (an open or orphaned end, a stale link, an incomplete split). */
  warningPoints: Point2D[];
  /**
   * Risers and drops: the duct's W × H footprint at the riser with one
   * diagonal (up) or both (down), and "▲ 600 · BOD 3269" (project convention).
   */
  risers: Array<{ box: Point2D[]; diagonals: Array<[Point2D, Point2D]>; label: string; labelPoint: Point2D; up: boolean }>;
  /** Insulated run: the insulation's outer face around each piece (drawn dashed), with its line as a piece's `strokes` (null: closed). */
  insulationOutlines: Point2D[][];
  insulationStrokes: Array<Point2D[][] | null>;
  /** Plenum boxes: their diagonals (the usual box symbol). */
  boxDiagonals: Array<[Point2D, Point2D]>;
  /** Fire dampers: the damper's box with one diagonal, labelled FD (the usual symbol). */
  fireDampers: Array<{ box: Point2D[]; diagonal: [Point2D, Point2D]; labelPoint: Point2D; label: string }>;
  /** Wall penetrations: the sleeve's opening through the wall (drawn dashed) and its mark and size. */
  sleeves: Array<{ outline: Point2D[]; labelPoint: Point2D; label: string; fireDamper: boolean }>;
  /** Access doors: the door, on the duct's side or (dashed: under it) in its bottom, labelled AD. */
  accessDoors: Array<{ door: Point2D[]; below: boolean; labelPoint: Point2D; label: string }>;
  /** Sound attenuators: the casing, its splitters (or pod) and the label SA. */
  attenuators: Array<{ casing: Point2D[]; splitters: Array<[Point2D, Point2D]>; labelPoint: Point2D; label: string }>;
}

/** Flange projection drawn beyond the duct side (mm). */
const FLANGE_TICK_OVERHANG_MM = 30;
const ARC_SEGMENTS = 12;

function normalOf(direction: Point2D): Point2D {
  return { x: -direction.y, y: direction.x };
}

function rectangle(start: Point2D, end: Point2D, direction: Point2D, halfWidth: number): Point2D[] {
  const n = scale(normalOf(direction), halfWidth);
  return [add(start, n), add(end, n), sub(end, n), sub(start, n)];
}

/** A closed outline's edges, the stretches `gaps` lays along them left out; null when none lies on it. */
function outlineWithGaps(polygon: readonly Point2D[], gaps: ReadonlyArray<readonly [Point2D, Point2D]>): Point2D[][] | null {
  const strokes: Point2D[][] = [];
  let gapped = false;
  polygon.forEach((a, index) => {
    const b = polygon[(index + 1) % polygon.length]!;
    const u = unit(sub(b, a));
    const length = dot(sub(b, a), u);
    const across = (point: Point2D) => Math.abs((point.x - a.x) * u.y - (point.y - a.y) * u.x);
    const cuts = gaps.filter(([p, q]) => across(p) < 0.5 && across(q) < 0.5).map(([p, q]) => {
      const [from, to] = [dot(sub(p, a), u), dot(sub(q, a), u)];
      return [Math.max(0, Math.min(from, to)), Math.min(length, Math.max(from, to))] as const;
    }).filter(([from, to]) => to > from).sort((x, y) => x[0] - y[0]);
    let cursor = 0;
    for (const [from, to] of cuts) {
      gapped = true;
      if (from > cursor) strokes.push([add(a, scale(u, cursor)), add(a, scale(u, from))]);
      cursor = Math.max(cursor, to);
    }
    if (cursor < length) strokes.push([add(a, scale(u, cursor)), b]);
  });
  return gapped ? strokes : null;
}

/** A piece's line where a radius take-off is one with its run; null where it is closed all round. `skin` is how far the outline stands off the clear section. */
function openStrokes(plan: DuctFabricationPlan, piece: DuctPiece, polygon: Point2D[], skin: number): Point2D[][] | null {
  if (piece.kind === 'takeoff' && piece.takeoff?.style === 'radius') return [polygon];
  if (piece.kind !== 'straight' || piece.vertical || piece.frame) return null;
  const leg = ductLegs(plan.spec)[piece.legIndex];
  const mouths = plan.teeMouths?.filter((mouth) => mouth.legIndex === piece.legIndex) ?? [];
  if (!leg || mouths.length === 0) return null;
  const n = normalOf(leg.direction);
  return outlineWithGaps(polygon, mouths.map((mouth) => {
    const wall = (station: number) => add(add(leg.start, scale(leg.direction, station)), scale(n, mouth.side * (piece.widthMm / 2 + skin)));
    return [wall(mouth.fromMm), wall(mouth.toMm)] as const;
  }));
}

/** A riser's plan footprint: H along its heading, W across. */
function riserBox(centre: Point2D, heading: Point2D, halfAlong: number, halfAcross: number): Point2D[] {
  return rectangle(sub(centre, scale(heading, halfAlong)), add(centre, scale(heading, halfAlong)), heading, halfAcross);
}

/**
 * Plan footprint of a vertical-plane fitting (an elbow or offset at a riser):
 * the band along the heading from its level end(s) to the riser's far face.
 */
/** A piece's plan outline with its sheet `sheet` thick (grown by the insulation for its outer face). */
function pieceOutline(piece: DuctPiece, sheet: number): Point2D[] | null {
  const halfWidth = piece.widthMm / 2 + sheet;
  if (piece.frame) return verticalFittingBand(piece, sheet).polygon;
  if (piece.vertical) return riserBox(piece.start, piece.direction, piece.heightMm / 2 + sheet, halfWidth);
  switch (piece.kind) {
    case 'elbow': return elbowOutline(piece.elbow!, halfWidth);
    case 'offset': return polylineOutline(piece.offset!.centreline, halfWidth);
    case 'transition': return transitionOutline(piece, sheet);
    case 'takeoff': return takeoffOutline(piece, sheet);
    case 'straight':
    case 'plenum':
    case 'damper':
    case 'access-door':
    case 'fire-damper': return rectangle(piece.start, piece.end, piece.direction, halfWidth);
    case 'attenuator': return rectangle(piece.start, piece.end, piece.direction, halfWidth + (piece.attenuator?.casingMm ?? 0));
    // A smooth Y is one body (its outline grows round it, the insulation's too); other splits draw their own parts.
    case 'split': return piece.split?.smooth ? smoothYPlanOutline(piece, sheet) : null;
    default: return null;
  }
}

function verticalFittingBand(piece: DuctPiece, sheet: number): { polygon: Point2D[]; from: Point2D; to: Point2D; mid: Point2D } {
  const frame = piece.frame!;
  const halfAlong = (piece.elbow?.inPlaneMm ?? piece.heightMm) / 2 + sheet;
  let values: number[];
  if (piece.kind === 'elbow' && piece.elbow) {
    const elbow = piece.elbow;
    // The level end reaches out along the heading; the riser end sits on the riser (s = 0).
    const levelEnd = Math.abs(elbow.inDirection.x) > 0.5 ? elbow.startPoint.x : elbow.endPoint.x;
    values = [levelEnd, -halfAlong, halfAlong];
  } else {
    values = (piece.offset?.centreline ?? []).map((point) => point.x);
  }
  const from = Math.min(...values);
  const to = Math.max(...values);
  const a = frameToPlan(frame, { x: from, y: 0 });
  const b = frameToPlan(frame, { x: to, y: 0 });
  return { polygon: rectangle(a, b, frame.heading, piece.widthMm / 2 + sheet), from: a, to: b, mid: scale(add(a, b), 0.5) };
}

function elbowOutline(elbow: DuctElbow, halfWidth: number): Point2D[] {
  const outerIn = perpToward(elbow.inDirection, -elbow.turnSign);
  const outerOut = perpToward(elbow.outDirection, -elbow.turnSign);
  const startHeel = add(elbow.startPoint, scale(outerIn, halfWidth));
  const startThroat = sub(elbow.startPoint, scale(outerIn, halfWidth));
  const endHeel = add(elbow.endPoint, scale(outerOut, halfWidth));
  const endThroat = sub(elbow.endPoint, scale(outerOut, halfWidth));
  if (elbow.style === 'radius' || elbow.style === 'gored') {
    const heel = sampleArc(elbow, elbow.centrelineRadiusMm + halfWidth, ARC_SEGMENTS);
    const throat = sampleArc(elbow, Math.max(0, elbow.centrelineRadiusMm - halfWidth), ARC_SEGMENTS);
    return [startHeel, ...heel, endHeel, endThroat, ...throat.reverse(), startThroat];
  }
  // Square throat: mitre vertices where the heel and throat lines meet.
  const miter = scale(add(outerIn, outerOut), halfWidth / (1 + dot(outerIn, outerOut)));
  return [startHeel, add(elbow.corner, miter), endHeel, endThroat, sub(elbow.corner, miter), startThroat];
}

function vanesOf(elbow: DuctElbow, halfWidth: number): Point2D[][] {
  if (elbow.style !== 'square-vaned' || elbow.vaneCount < 1) return [];
  const outerIn = perpToward(elbow.inDirection, -elbow.turnSign);
  const outerOut = perpToward(elbow.outDirection, -elbow.turnSign);
  const miter = scale(add(outerIn, outerOut), halfWidth / (1 + dot(outerIn, outerOut)));
  const inner = sub(elbow.corner, miter);
  const outer = add(elbow.corner, miter);
  // Vane radius from the SMACNA Fig. 2-3 schedule, never wider than the pitch it is drawn at.
  const pitch = (2 * halfWidth * Math.SQRT2) / (elbow.vaneCount + 1);
  const radius = Math.min(elbow.vanes?.spec.radiusMm ?? 51, pitch * 1.5);
  const vanes: Point2D[][] = [];
  for (let index = 1; index <= elbow.vaneCount; index += 1) {
    const p = add(inner, scale(sub(outer, inner), index / (elbow.vaneCount + 1)));
    vanes.push([sub(p, scale(elbow.inDirection, radius)), p, add(p, scale(elbow.outDirection, radius))]);
  }
  return vanes;
}

/** Outline of a constant-width duct along a polyline, mitred at every vertex. */
export function polylineOutline(points: readonly Point2D[], halfWidth: number): Point2D[] {
  const left: Point2D[] = [];
  const right: Point2D[] = [];
  for (let index = 0; index < points.length; index += 1) {
    const before = index > 0 ? normalOf(unit(sub(points[index]!, points[index - 1]!))) : null;
    const after = index + 1 < points.length ? normalOf(unit(sub(points[index + 1]!, points[index]!))) : null;
    const n1 = before ?? after!;
    const n2 = after ?? before!;
    const sum = add(n1, n2);
    const miter = Math.hypot(sum.x, sum.y) < 1e-9 ? n1 : unit(sum);
    const reach = halfWidth / Math.max(0.2, dot(miter, n1));
    left.push(add(points[index]!, scale(miter, reach)));
    right.push(sub(points[index]!, scale(miter, reach)));
  }
  return [...left, ...right.reverse()];
}

function transitionOutline(piece: DuctPiece, sheet: number): Point2D[] {
  const n = normalOf(piece.direction);
  const neck = Math.min(piece.transition?.neckMm ?? 0, piece.lengthMm / 2);
  const h1 = piece.widthMm / 2 + sheet;
  const h2 = piece.endWidthMm / 2 + sheet;
  const s1 = add(piece.start, scale(piece.direction, neck));
  const s2 = sub(piece.end, scale(piece.direction, neck));
  return [
    add(piece.start, scale(n, h1)), add(s1, scale(n, h1)), add(s2, scale(n, h2)), add(piece.end, scale(n, h2)),
    sub(piece.end, scale(n, h2)), sub(s2, scale(n, h2)), sub(s1, scale(n, h1)), sub(piece.start, scale(n, h1)),
  ];
}

/** Half the collar's width where it meets its parent: the cone's mouth, else the branch. */
function collarMouthHalf(piece: DuctPiece, sheet: number): number {
  const takeoff = piece.takeoff;
  return (takeoff?.style === 'conical' || takeoff?.style === 'round-conical') && takeoff.openingMm
    ? takeoff.openingMm / 2 + sheet : piece.widthMm / 2 + sheet;
}

/**
 * A collar off a round main meets it along the main's side line in plan: both
 * of its sides run back to that line (or are cut back to it), so a 45° lateral
 * neither leaves a gap beside the main nor overlaps it. Its two corners there,
 * left then right of the branch; null for a collar off a flat wall. `sheet` is
 * the outline's growth (the sheet, or the sheet and insulation), applied to the
 * main as well.
 */
export function roundMainCollarStart(piece: DuctPiece, sheet: number): [Point2D, Point2D] | null {
  const main = piece.takeoff?.roundMain;
  if (!main) return null;
  const outward = sub(piece.start, main.axisPoint);
  const reach = Math.hypot(outward.x, outward.y);
  if (reach < 1e-6) return null;
  const n = scale(outward, 1 / reach);
  const edge = add(main.axisPoint, scale(n, main.diameterMm / 2 + main.sheetMm + sheet - (piece.sheetThicknessMm ?? 1)));
  const across = normalOf(piece.direction);
  const half = piece.widthMm / 2 + sheet;
  const mouth = collarMouthHalf(piece, sheet);
  const corner = (side: 1 | -1): Point2D => {
    const far = add(piece.end, scale(across, side * half));
    const near = add(piece.start, scale(across, side * mouth));
    const span = dot(sub(near, far), n);
    return Math.abs(span) < 1e-9 ? near : add(far, scale(sub(near, far), dot(sub(edge, far), n) / span));
  };
  return [corner(1), corner(-1)];
}

/** Take-off: a straight collar, a shoe with its 45° lead-in toward the parent's start, or a radius take-off's sweep. */
function takeoffOutline(piece: DuctPiece, sheet: number): Point2D[] {
  if (piece.takeoff?.style === 'radius') {
    const u = piece.direction;
    const v = piece.takeoff.parentDirection;
    return radiusTakeoffOutline(radiusTakeoffShape(piece.widthMm, piece.takeoff.radiusRatio), piece.lengthMm, sheet)
      .map(({ a, b }) => add(add(piece.start, scale(u, a)), scale(v, b)));
  }
  const half = piece.widthMm / 2 + sheet;
  const lead = piece.takeoff?.leadInMm ?? 0;
  const saddle = roundMainCollarStart(piece, sheet);
  if (saddle) {
    const n = normalOf(piece.direction);
    return [saddle[0], add(piece.end, scale(n, half)), sub(piece.end, scale(n, half)), saddle[1]];
  }
  if ((piece.takeoff?.style === 'conical' || piece.takeoff?.style === 'round-conical') && piece.takeoff.openingMm) {
    // Cone: the mouth on the parent wall is wider than the branch (SMACNA Fig. 2-6, D1 ≥ D2).
    const n = normalOf(piece.direction);
    const mouth = collarMouthHalf(piece, sheet);
    return [add(piece.start, scale(n, mouth)), add(piece.end, scale(n, half)), sub(piece.end, scale(n, half)), sub(piece.start, scale(n, mouth))];
  }
  if (lead <= 0 || !piece.takeoff) return rectangle(piece.start, piece.end, piece.direction, half);
  const u = piece.direction;
  const v = piece.takeoff.parentDirection;
  const at = (a: number, b: number) => add(add(piece.start, scale(u, a)), scale(v, b));
  const length = piece.lengthMm;
  return [at(0, -half - lead), at(0, half), at(length, half), at(length, -half), at(Math.min(lead, length), -half)];
}

/**
 * Square-to-round fold lines in plan: from each corner of the rectangular end
 * to the round end's 45° points, the usual symbol for the development.
 */
function squareToRoundFolds(piece: DuctPiece, sheet: number): Array<[Point2D, Point2D]> {
  if (piece.kind !== 'transition' || (piece.diameterMm === undefined) === (piece.endDiameterMm === undefined)) return [];
  const n = normalOf(piece.direction);
  const neck = Math.min(piece.transition?.neckMm ?? 0, piece.lengthMm / 2);
  const rectFirst = piece.diameterMm === undefined;
  const rectHalf = (rectFirst ? piece.widthMm : piece.endWidthMm) / 2 + sheet;
  const roundHalf = ((rectFirst ? piece.endDiameterMm! : piece.diameterMm!) / 2 + sheet) * Math.SQRT1_2;
  const rectAt = rectFirst ? add(piece.start, scale(piece.direction, neck)) : sub(piece.end, scale(piece.direction, neck));
  const roundAt = rectFirst ? sub(piece.end, scale(piece.direction, neck)) : add(piece.start, scale(piece.direction, neck));
  return [
    [add(rectAt, scale(n, rectHalf)), add(roundAt, scale(n, roundHalf))],
    [sub(rectAt, scale(n, rectHalf)), sub(roundAt, scale(n, roundHalf))],
  ];
}

function readableAngle(direction: Point2D): number {
  let angle = (Math.atan2(direction.y, direction.x) * 180) / Math.PI;
  if (angle > 90) angle -= 180;
  if (angle <= -90) angle += 180;
  return angle;
}

function sectionKey(section: DuctLeg): string {
  return section.diameterMm !== undefined ? `d${Math.round(section.diameterMm)}` : `${Math.round(section.widthMm)}x${Math.round(section.heightMm)}`;
}

/**
 * Seams of a gored elbow: n pieces over θ are two half-gores and n − 2 full
 * gores, so the n − 1 seams sit at θ/(2(n − 1)) + k·θ/(n − 1).
 */
function goreSeams(elbow: DuctElbow, halfWidth: number): Array<[Point2D, Point2D]> {
  const pieces = elbow.gores ?? 0;
  if (elbow.style !== 'gored' || pieces < 2 || !elbow.arcCentre) return [];
  const theta = (elbow.angleDeg * Math.PI) / 180;
  const step = theta / (pieces - 1);
  const start = sub(elbow.bendStart, elbow.arcCentre);
  const startAngle = Math.atan2(start.y, start.x);
  const seams: Array<[Point2D, Point2D]> = [];
  for (let k = 0; k < pieces - 1; k += 1) {
    const angle = startAngle + elbow.turnSign * (step / 2 + k * step);
    const radial = { x: Math.cos(angle), y: Math.sin(angle) };
    seams.push([
      add(elbow.arcCentre, scale(radial, Math.max(0, elbow.centrelineRadiusMm - halfWidth))),
      add(elbow.arcCentre, scale(radial, elbow.centrelineRadiusMm + halfWidth)),
    ]);
  }
  return seams;
}

/** Stations this close count as one (mm). */
const STATION_TOLERANCE_MM = 1;

/**
 * "674×164 · GI 0.60 (26 ga) · TDC · BOD 2669" for one section of the run (at `bottomZ` when given); `outdoors`: on the part
 * outside the building, its own rubber, clad ("NBR 40 clad").
 */
export function ductTagText(plan: DuctFabricationPlan, section: DuctLeg = plan.spec.legs[0]!, bottomZ?: number, outdoors = false): string {
  const legIndex = Math.max(0, plan.spec.legs.findIndex((leg) => sectionKey(leg) === sectionKey(section)));
  const construction = plan.constructionByLeg[legIndex];
  const round = section.diameterMm !== undefined;
  const size = round ? `Ø${Math.round(section.diameterMm!)}` : `${Math.round(section.widthMm)}×${Math.round(section.heightMm)}`;
  if (!construction || construction.status !== 'ok' || construction.sheetThicknessMm === null) {
    return `${size} · ${construction?.status === 'unsupported-pressure' ? `${construction.pressureClassPa} Pa unsupported` : 'construction unresolved'}`;
  }
  const sheet = construction.sheetThicknessMm;
  // Outdoors (the part before the roof or the outside wall), its own rubber under its cladding.
  const clad = outdoors && plan.insulationMm > 0 && plan.outdoor ? plan.outdoor.thicknessMm : null;
  const rubber = clad ?? plan.insulationMm;
  // BOD is the outside bottom: of the sheet, or of the insulation on an insulated run.
  const bod = Math.round((bottomZ ?? plan.spec.path[legIndex]!.z) - sheet - rubber);
  const seam = round ? ` · ${plan.seamRound === 'spiral' ? 'spiral' : 'long seam'}` : '';
  const insulation = plan.insulationMm > 0 ? ` · NBR ${Math.round(rubber)}${clad !== null ? ' clad' : ''}` : '';
  return `${size} · GI ${sheet.toFixed(2)} (${gaugeLabelForSheet(sheet)})${seam}${insulation} · ${describeJoint(construction.joint).split(' (')[0]} · BOD ${bod}`;
}

export function buildDuctPlanPresentation(plan: DuctFabricationPlan): DuctPlanPresentation {
  const piecePolygons: DuctPlanPresentation['piecePolygons'] = [];
  const connectorHatch: Point2D[][] = [];
  const vanes: Point2D[][] = [];
  const goreLines: Array<[Point2D, Point2D]> = [];
  const dampers: DuctPlanPresentation['dampers'] = [];
  const marks: DuctPlanPresentation['marks'] = [];
  const centreline: Point2D[] = [];
  const boxDiagonals: Array<[Point2D, Point2D]> = [];
  const fireDampers: DuctPlanPresentation['fireDampers'] = [];
  const accessDoors: DuctPlanPresentation['accessDoors'] = [];
  const attenuators: DuctPlanPresentation['attenuators'] = [];
  const tags: DuctPlanTag[] = [];
  for (const piece of plan.pieces) {
    const sheet = piece.sheetThicknessMm ?? 1;
    const halfWidth = piece.widthMm / 2 + sheet;
    const mid = scale(add(piece.start, piece.end), 0.5);
    if (piece.frame) {
      // Elbow or offset at a riser: in plan, the band it covers along the heading.
      const band = verticalFittingBand(piece, sheet);
      piecePolygons.push({ mark: piece.mark, kind: piece.kind, polygon: band.polygon });
      marks.push({ point: band.mid, text: piece.mark });
      centreline.push(band.from, band.to);
      continue;
    }
    if (piece.vertical) {
      // Riser pieces stack on the riser's footprint (the riser symbol labels them).
      piecePolygons.push({ mark: piece.mark, kind: piece.kind, polygon: riserBox(piece.start, piece.direction, piece.heightMm / 2 + sheet, halfWidth) });
      continue;
    }
    switch (piece.kind) {
      case 'elbow': {
        piecePolygons.push({ mark: piece.mark, kind: piece.kind, polygon: elbowOutline(piece.elbow!, halfWidth) });
        vanes.push(...vanesOf(piece.elbow!, halfWidth));
        goreLines.push(...goreSeams(piece.elbow!, halfWidth));
        marks.push({ point: piece.elbow!.corner, text: piece.mark });
        const elbow = piece.elbow!;
        centreline.push(piece.start, ...(elbow.style !== 'square-vaned' ? sampleArc(elbow, elbow.centrelineRadiusMm, ARC_SEGMENTS) : [elbow.corner]), piece.end);
        break;
      }
      case 'end-cap': {
        const n = normalOf(piece.direction);
        const outward = scale(piece.direction, 6);
        piecePolygons.push({ mark: piece.mark, kind: piece.kind, polygon: [
          add(piece.end, scale(n, halfWidth)), add(add(piece.end, scale(n, halfWidth)), outward),
          add(sub(piece.end, scale(n, halfWidth)), outward), sub(piece.end, scale(n, halfWidth)),
        ] });
        break;
      }
      case 'split': {
        const split = piece.split!;
        const half = split.parentSection.widthMm / 2 + sheet;
        if (split.style === 'wye') {
          // Round wye: each 45° leg tapers from the main to its outlet.
          for (const branch of split.branches) {
            const out = unit(sub(branch.outlet.point, split.origin));
            const across = normalOf(out);
            const branchHalf = branch.section.widthMm / 2 + sheet;
            piecePolygons.push({ mark: piece.mark, kind: piece.kind, polygon: [
              add(split.origin, scale(across, half)), add(branch.outlet.point, scale(across, branchHalf)),
              sub(branch.outlet.point, scale(across, branchHalf)), sub(split.origin, scale(across, half)),
            ] });
            centreline.push(split.origin, branch.outlet.point);
          }
          for (const side of split.cappedSides) {
            const out = unit(add(split.direction, scale(split.normal, side)));
            const cap = add(split.origin, scale(out, half));
            const across = normalOf(out);
            piecePolygons.push({ mark: piece.mark, kind: piece.kind, polygon: [
              add(split.origin, scale(across, half)), add(cap, scale(across, half * 0.8)), sub(cap, scale(across, half * 0.8)), sub(split.origin, scale(across, half)),
            ] });
          }
        } else if (split.style === 'bullhead') {
          const far = add(split.origin, scale(split.direction, split.depthMm));
          piecePolygons.push({ mark: piece.mark, kind: piece.kind, polygon: [
            add(split.origin, scale(split.normal, half)), add(far, scale(split.normal, half)),
            sub(far, scale(split.normal, half)), sub(split.origin, scale(split.normal, half)),
          ] });
          for (const branch of split.branches) {
            const offset = branch.side * (split.parentSection.widthMm / 2 - branch.section.widthMm / 2);
            const corner = add(add(split.origin, scale(split.normal, offset)), scale(split.direction, split.neckMm + branch.section.widthMm / 2));
            const turn = squareElbowGeometry(corner, split.direction, scale(split.normal, branch.side), branch.section.widthMm, 0);
            vanes.push(...vanesOf({ ...turn, style: 'square-vaned', vaneCount: branch.vaneCount }, branch.section.widthMm / 2));
          }
        } else if (split.smooth) {
          // A smooth Y: its one body, each leg's centreline branching from the run's axis, a shallower outlet's transition.
          piecePolygons.push({ mark: piece.mark, kind: piece.kind, polygon: smoothYPlanOutline(piece, sheet) });
          for (const branch of split.branches) {
            if (!branch.elbow) continue;
            const elbow = branch.elbow;
            centreline.push(CENTRELINE_BREAK, split.origin, elbow.startPoint, ...sampleArc(elbow, elbow.centrelineRadiusMm, ARC_SEGMENTS), elbow.endPoint);
            if (branch.transition) {
              const across = normalOf(branch.outlet.direction);
              const from = branch.leg.widthMm / 2 + sheet;
              const to = branch.section.widthMm / 2 + sheet;
              const { start, end } = branch.transition;
              piecePolygons.push({ mark: piece.mark, kind: piece.kind, polygon: [
                add(start, scale(across, from)), add(end, scale(across, to)), sub(end, scale(across, to)), sub(start, scale(across, from)),
              ] });
              centreline.push(end);
            }
          }
        } else {
          for (const branch of split.branches) {
            if (!branch.elbow) continue;
            if (branch.taper) {
              // A tapered leg: its neck at the leg's width, its bend to the outlet's, its outlet neck.
              const samples = branch.taper.samples;
              const first = samples[0]!;
              const last = samples[samples.length - 1]!;
              const rails = [
                { point: branch.elbow.startPoint, across: first.across, half: first.halfWidthMm + sheet },
                ...samples.map((sample) => ({ point: sample.point, across: sample.across, half: sample.halfWidthMm + sheet })),
                { point: branch.outlet.point, across: last.across, half: last.halfWidthMm + sheet },
              ];
              piecePolygons.push({ mark: piece.mark, kind: piece.kind, polygon: [
                ...rails.map((rail) => add(rail.point, scale(rail.across, rail.half))),
                ...[...rails].reverse().map((rail) => sub(rail.point, scale(rail.across, rail.half))),
              ] });
              centreline.push(...rails.map((rail) => rail.point));
              continue;
            }
            const elbow: DuctElbow = { ...branch.elbow, style: 'radius', vaneCount: 0 };
            piecePolygons.push({ mark: piece.mark, kind: piece.kind, polygon: elbowOutline(elbow, branch.leg.widthMm / 2 + sheet) });
            centreline.push(elbow.startPoint, ...sampleArc(elbow, elbow.centrelineRadiusMm, ARC_SEGMENTS), elbow.endPoint);
            if (branch.transition) {
              // A divided-flow leg's transition to its outlet, inside the fitting.
              const across = normalOf(branch.outlet.direction);
              const from = branch.leg.widthMm / 2 + sheet;
              const to = branch.section.widthMm / 2 + sheet;
              const { start, end } = branch.transition;
              piecePolygons.push({ mark: piece.mark, kind: piece.kind, polygon: [
                add(start, scale(across, from)), add(end, scale(across, to)), sub(end, scale(across, to)), sub(start, scale(across, from)),
              ] });
              centreline.push(start, end);
            }
          }
          if (split.splitter) {
            // The splitter between the legs: a sheet on edge.
            const half = scale(split.normal, sheet / 2 + 0.5);
            const { from, to } = split.splitter;
            piecePolygons.push({ mark: piece.mark, kind: piece.kind, polygon: [add(from, half), add(to, half), sub(to, half), sub(from, half)] });
          }
          for (const side of split.cappedSides) {
            // A capped half of the Y: a blank plate across that half of the run.
            const a = add(split.origin, scale(split.normal, side * half));
            piecePolygons.push({ mark: piece.mark, kind: piece.kind, polygon: [a, add(a, scale(split.direction, 6)), add(split.origin, scale(split.direction, 6)), split.origin] });
          }
        }
        // (A smooth Y's mark on its wider leg's centreline, mid-bend: on its axis past the crotch would be outside it.)
        const wider = split.smooth ? [...split.branches].filter((branch) => branch.elbow).sort((a, b) => b.leg.widthMm - a.leg.widthMm)[0] : undefined;
        marks.push({
          point: wider?.elbow ? sampleArc(wider.elbow, wider.elbow.centrelineRadiusMm, 2)[1]! : add(split.origin, scale(split.direction, split.depthMm / 2)),
          text: piece.mark,
        });
        break;
      }
      case 'offset': {
        const offset = piece.offset!;
        piecePolygons.push({ mark: piece.mark, kind: piece.kind, polygon: polylineOutline(offset.centreline, halfWidth) });
        marks.push({ point: offset.centreline[Math.floor(offset.centreline.length / 2)]!, text: piece.mark });
        centreline.push(...offset.centreline);
        break;
      }
      case 'flex': {
        // Flexible runout: its outline along the curve, the usual zig-zag, and its tag.
        const plan = piece.flex!.points.map((point) => ({ x: point.x, y: point.y }));
        const path = plan.filter((point, index) => index === 0 || Math.hypot(point.x - plan[index - 1]!.x, point.y - plan[index - 1]!.y) > 1);
        if (path.length < 2) break;
        piecePolygons.push({ mark: piece.mark, kind: piece.kind, polygon: polylineOutline(path, piece.widthMm / 2) });
        const zig: Point2D[] = [];
        const steps = Math.max(4, Math.round(piece.lengthMm / 60));
        const flat = path;
        let travelled = 0;
        const segments = flat.slice(1).map((point, index) => {
          const from = flat[index]!;
          const length = Math.hypot(point.x - from.x, point.y - from.y);
          travelled += length;
          return { from, to: point, length, end: travelled };
        });
        for (let k = 0; k <= steps; k += 1) {
          const at = (travelled * k) / steps;
          const segment = segments.find((candidate) => candidate.end >= at - 1e-6) ?? segments[segments.length - 1]!;
          const t = segment.length > 1e-9 ? 1 - (segment.end - at) / segment.length : 0;
          const point = { x: segment.from.x + (segment.to.x - segment.from.x) * t, y: segment.from.y + (segment.to.y - segment.from.y) * t };
          const n = normalOf(unit(sub(segment.to, segment.from)));
          zig.push(add(point, scale(n, (k % 2 === 0 ? 1 : -1) * piece.widthMm * 0.4)));
        }
        connectorHatch.push(zig);
        centreline.push(...path);
        const middle = path[Math.floor(path.length / 2)]!;
        // Along the runout where it is: its middle, then a third of the way along from either end.
        const flexAnchors = [0.5, 1 / 3, 2 / 3].map((fraction): DuctTagAnchor => {
          const index = Math.min(path.length - 2, Math.max(0, Math.round((path.length - 1) * fraction) - 1));
          const tangent = unit(sub(path[index + 1]!, path[index]!));
          return { point: scale(add(path[index]!, path[index + 1]!), 0.5), normal: scale(normalOf(tangent), -1), halfWidthMm: piece.widthMm / 2, spanMm: null, angleDeg: readableAngle(tangent) };
        });
        tags.push({
          point: add(middle, { x: 0, y: -(piece.widthMm / 2 + 60) }), angleDeg: 0,
          text: `FLEX Ø${Math.round(piece.widthMm)} · ${(piece.lengthMm / 1000).toFixed(2)} m${piece.flex!.type === 'nm-il' ? ' · insulated' : ''}`,
          // A runout's size is its terminal's neck, which the terminal's tag gives: no short form.
          short: null,
          anchors: flexAnchors,
          areaMm2: (Math.PI * piece.widthMm * piece.widthMm) / 4,
        });
        break;
      }
      case 'plenum': {
        const box = rectangle(piece.start, piece.end, piece.direction, halfWidth);
        piecePolygons.push({ mark: piece.mark, kind: piece.kind, polygon: box });
        boxDiagonals.push([box[0]!, box[2]!], [box[1]!, box[3]!]);
        marks.push({ point: mid, text: piece.mark });
        centreline.push(piece.start, piece.end);
        tags.push({
          point: add(mid, scale(normalOf(piece.direction), -(halfWidth + 70))), angleDeg: readableAngle(piece.direction),
          text: `PLENUM ${Math.round(piece.widthMm)}×${Math.round(piece.heightMm)}×${Math.round(piece.lengthMm)} · GI ${sheet.toFixed(2)}`,
          short: `PLENUM ${Math.round(piece.widthMm)}×${Math.round(piece.heightMm)}`,
          anchors: [{ point: mid, normal: scale(normalOf(piece.direction), -1), halfWidthMm: halfWidth + plan.insulationMm, spanMm: null, angleDeg: readableAngle(piece.direction) }],
          areaMm2: piece.widthMm * piece.heightMm,
        });
        break;
      }
      case 'transition': {
        piecePolygons.push({ mark: piece.mark, kind: piece.kind, polygon: transitionOutline(piece, sheet) });
        goreLines.push(...squareToRoundFolds(piece, sheet));
        marks.push({ point: mid, text: piece.mark });
        centreline.push(piece.start, piece.end);
        break;
      }
      case 'takeoff': {
        piecePolygons.push({ mark: piece.mark, kind: piece.kind, polygon: takeoffOutline(piece, sheet) });
        marks.push({ point: mid, text: piece.mark });
        centreline.push(piece.start, piece.end);
        break;
      }
      case 'attenuator': {
        // The casing proud of the duct, the splitters (a rectangular attenuator) or the pod (a round one) along it.
        const casing = halfWidth + (piece.attenuator?.casingMm ?? 0);
        const box = rectangle(piece.start, piece.end, piece.direction, casing);
        piecePolygons.push({ mark: piece.mark, kind: piece.kind, polygon: box });
        marks.push({ point: mid, text: piece.mark });
        centreline.push(piece.start, piece.end);
        const n = normalOf(piece.direction);
        const inset = scale(piece.direction, Math.min(80, piece.lengthMm / 6));
        const splitters: Array<[Point2D, Point2D]> = piece.attenuator?.type === 'podded'
          ? [[add(piece.start, inset), sub(piece.end, inset)]]
          : [-1 / 3, 1 / 3].map((at): [Point2D, Point2D] => [add(add(piece.start, inset), scale(n, halfWidth * at * 2)), add(sub(piece.end, inset), scale(n, halfWidth * at * 2))]);
        attenuators.push({ casing: box, splitters, labelPoint: add(mid, scale(n, casing + 55)), label: `SA ${piece.mark}` });
        break;
      }
      case 'access-door': {
        piecePolygons.push({ mark: piece.mark, kind: piece.kind, polygon: rectangle(piece.start, piece.end, piece.direction, halfWidth) });
        marks.push({ point: mid, text: piece.mark });
        centreline.push(piece.start, piece.end);
        const n = normalOf(piece.direction);
        const door = piece.accessDoor?.sizeMm ?? 300;
        const half = scale(piece.direction, door / 2);
        // A bottom door is seen through the duct (dashed, inside it); a side door stands on the duct's side.
        const below = piece.accessDoor?.face !== 'side';
        const across = below ? Math.min(door / 2, halfWidth - 10) : 0;
        const base = below ? mid : add(mid, scale(n, halfWidth));
        const doorOutline = below
          ? [add(sub(base, half), scale(n, across)), add(add(base, half), scale(n, across)), sub(add(base, half), scale(n, across)), sub(sub(base, half), scale(n, across))]
          : [sub(base, half), add(base, half), add(add(base, half), scale(n, 25)), add(sub(base, half), scale(n, 25))];
        accessDoors.push({ door: doorOutline, below, labelPoint: add(mid, scale(n, halfWidth + 60)), label: `AD ${door}×${door}` });
        break;
      }
      default: {
        piecePolygons.push({ mark: piece.mark, kind: piece.kind, polygon: rectangle(piece.start, piece.end, piece.direction, halfWidth) });
        marks.push({ point: mid, text: piece.mark });
        centreline.push(piece.start, piece.end);
        const n = normalOf(piece.direction);
        if (piece.kind === 'damper') {
          const skew = scale(piece.direction, Math.min(piece.lengthMm / 3, halfWidth / 2));
          dampers.push({
            blade: [sub(sub(mid, scale(n, halfWidth * 0.9)), skew), add(add(mid, scale(n, halfWidth * 0.9)), skew)],
            quadrant: add(mid, scale(n, halfWidth + 45)),
          });
        }
        if (piece.kind === 'fire-damper') {
          const box = rectangle(piece.start, piece.end, piece.direction, halfWidth);
          fireDampers.push({ box, diagonal: [box[0]!, box[2]!], labelPoint: add(mid, scale(n, halfWidth + 55)), label: `FD ${piece.mark}` });
        }
        if (piece.kind === 'connector') {
          const metal = Math.min(piece.lengthMm / 3, piece.connectorMetalMm ?? piece.lengthMm * 0.3);
          const from = add(piece.start, scale(piece.direction, metal));
          const to = sub(piece.end, scale(piece.direction, metal));
          const zig: Point2D[] = [];
          const steps = 8;
          for (let index = 0; index <= steps; index += 1) {
            const along = add(from, scale(sub(to, from), index / steps));
            zig.push(add(along, scale(n, (index % 2 === 0 ? 1 : -1) * halfWidth * 0.8)));
          }
          connectorHatch.push(zig);
        }
      }
    }
  }
  // A collar off a round main joins it along the main's side line (a lateral's runs on the slant).
  const collar = plan.pieces.find((piece) => piece.kind === 'takeoff' && piece.takeoff?.roundMain);
  const collarJoint = collar ? roundMainCollarStart(collar, collar.sheetThicknessMm ?? 1) : null;
  // Flanges only: a runout's draw bands and a terminal's spigot carry no flange tick.
  const byMark = new Map(plan.pieces.map((piece) => [piece.mark, piece]));
  for (const entry of piecePolygons) {
    const piece = byMark.get(entry.mark);
    const strokes = piece ? openStrokes(plan, piece, entry.polygon, piece.sheetThicknessMm ?? 1) : null;
    if (strokes) entry.strokes = strokes;
  }
  const insulated = plan.insulationMm > 0
    ? plan.pieces.filter((piece) => piece.kind !== 'connector' && piece.kind !== 'fire-damper').flatMap((piece) => {
      // (Outdoors, its own thickness under its cladding.)
      const outside = plan.outdoor && outdoorShare(piece, plan.outdoor.toStationMm) > 0.5;
      const skin = (piece.sheetThicknessMm ?? 1) + (outside ? plan.outdoor!.thicknessMm : plan.insulationMm);
      const outline = pieceOutline(piece, skin);
      return outline ? [{ outline, strokes: openStrokes(plan, piece, outline, skin) }] : [];
    })
    : [];
  const jointTicks = plan.joints.filter((joint) => !joint.vertical && joint.kind !== 'flex-connection' && joint.kind !== 'terminal-connection').map((joint) => {
    if (joint.kind === 'tap-connection' && collarJoint) return { a: collarJoint[0], b: collarJoint[1], kind: joint.kind };
    const n = normalOf(joint.direction);
    const half = joint.outerWidthMm / 2 + (joint.kind === 'unit-connection' || joint.kind === 'tap-connection' ? 0 : FLANGE_TICK_OVERHANG_MM);
    return { a: add(joint.point, scale(n, half)), b: sub(joint.point, scale(n, half)), kind: joint.kind };
  });

  // One tag per distinct section and level, at the middle of its longest straight stretch (level straight pieces end
  // to end along one leg: the tag may take the stretch's length, not just one fabricated section's).
  const stretches: Array<{ key: string; first: DuctPiece; last: DuctPiece; lengthMm: number }> = [];
  for (const piece of plan.pieces) {
    if (piece.kind !== 'straight' || piece.vertical) continue;
    const key = `${sectionKey(piece)}@${Math.round(piece.bottomZ)}`;
    const open = stretches[stretches.length - 1];
    if (open && open.key === key && open.last.legIndex === piece.legIndex && Math.hypot(open.last.end.x - piece.start.x, open.last.end.y - piece.start.y) < 1) {
      open.last = piece;
      open.lengthMm += piece.lengthMm;
    } else stretches.push({ key, first: piece, last: piece, lengthMm: piece.lengthMm });
  }
  const bySection = new Map<string, Array<(typeof stretches)[number]>>();
  for (const stretch of stretches) bySection.set(stretch.key, [...(bySection.get(stretch.key) ?? []), stretch]);
  // No level straight at all (a run of fittings, or a riser): one tag on its first piece, where the run draws it.
  if (bySection.size === 0 && plan.pieces[0]) {
    const piece = plan.pieces[0];
    bySection.set(sectionKey(piece), [{ key: sectionKey(piece), first: piece, last: piece, lengthMm: 0 }]);
  }
  for (const sectionStretches of bySection.values()) {
    // The longest stretches first; the tag may go at the middle of any of them, else a quarter of the way along.
    const ranked = [...sectionStretches].sort((a, b) => b.lengthMm - a.lengthMm).slice(0, 3);
    const { first: piece, last } = ranked[0]!;
    const middle = scale(add(piece.start, last.end), 0.5);
    const round = piece.diameterMm !== undefined;
    const halfWidthMm = piece.widthMm / 2 + plan.insulationMm;
    const along = (stretch: (typeof stretches)[number], fraction: number): DuctTagAnchor => ({
      point: add(stretch.first.start, scale(sub(stretch.last.end, stretch.first.start), fraction)),
      normal: scale(normalOf(stretch.first.direction), -1), halfWidthMm, angleDeg: readableAngle(stretch.first.direction),
      // Centred there, the tag may take twice the distance to the nearer end of the stretch.
      spanMm: 2 * Math.min(fraction, 1 - fraction) * stretch.lengthMm,
    });
    const level = ranked[0]!.lengthMm > 0;
    tags.push({
      point: add(middle, scale(normalOf(piece.direction), -(piece.widthMm / 2 + 70))),
      angleDeg: readableAngle(piece.direction),
      text: ductTagText(plan, { widthMm: piece.widthMm, heightMm: piece.heightMm, ...(round ? { diameterMm: piece.diameterMm } : {}) },
        piece.vertical ? undefined : piece.bottomZ, outdoorShare(piece, plan.outdoor?.toStationMm ?? null) > 0.5),
      short: round ? `Ø${Math.round(piece.diameterMm!)}` : `${Math.round(piece.widthMm)}×${Math.round(piece.heightMm)}`,
      ...(level ? { anchors: [...ranked.map((stretch) => along(stretch, 0.5)), ...ranked.flatMap((stretch) => [along(stretch, 0.25), along(stretch, 0.75)])] } : {}),
      areaMm2: round ? (Math.PI * piece.diameterMm! * piece.diameterMm!) / 4 : piece.widthMm * piece.heightMm,
    });
  }

  // Risers and drops, from the run's own legs (also where an offset took the whole leg).
  const risers: DuctPlanPresentation['risers'] = [];
  let legStartMm = 0;
  for (const leg of ductLegs(plan.spec)) {
    const fromMm = legStartMm;
    legStartMm += leg.lengthMm;
    if (!leg.vertical) continue;
    const section = plan.spec.legs[leg.index]!;
    const sheet = plan.constructionByLeg[leg.index]?.sheetThicknessMm ?? 1;
    const centre = { x: leg.start.x, y: leg.start.y };
    const halfAlong = section.heightMm / 2 + sheet;
    const halfAcross = section.widthMm / 2 + sheet;
    const box = riserBox(centre, leg.direction, halfAlong, halfAcross);
    const up = leg.vertical > 0;
    const diagonals: Array<[Point2D, Point2D]> = up ? [[box[0]!, box[2]!]] : [[box[0]!, box[2]!], [box[1]!, box[3]!]];
    const rise = Math.round(Math.abs(leg.end.z - leg.start.z));
    // Outdoors (a rooftop unit's drop over the roof, a ground unit's riser beside the wall): its own rubber, clad, said;
    // a drop through the roof is clad above it. Its BOD with the rubber at its foot.
    const toMm = plan.insulationMm > 0 && plan.outdoor ? plan.outdoor.toStationMm : null;
    const outdoors = toMm !== null && fromMm + leg.lengthMm <= toMm + STATION_TOLERANCE_MM;
    const through = toMm !== null && !outdoors && fromMm < toMm - STATION_TOLERANCE_MM;
    const clad = outdoors || through ? ` · NBR ${Math.round(plan.outdoor!.thicknessMm)} clad${through ? ' above the roof' : ''}` : '';
    risers.push({
      box, diagonals, up,
      label: `${up ? '▲' : '▼'} ${rise} · BOD ${Math.round(leg.end.z - sheet - (outdoors ? plan.outdoor!.thicknessMm : plan.insulationMm))}${clad}`,
      labelPoint: add(add(centre, scale(normalOf(leg.direction), halfAcross + 60)), scale(leg.direction, halfAlong)),
    });
  }

  return {
    id: plan.elementId,
    service: plan.spec.service,
    status: plan.status,
    piecePolygons,
    jointTicks,
    connectorHatch,
    vanes,
    goreLines,
    dampers,
    centreline,
    marks,
    tags,
    errorPoints: plan.issues.filter((issue) => issue.severity === 'error' && issue.point).map((issue) => issue.point!),
    warningPoints: plan.issues.filter((issue) => issue.severity === 'warning' && issue.point).map((issue) => issue.point!),
    risers,
    boxDiagonals,
    fireDampers,
    accessDoors,
    attenuators,
    sleeves: [
      ...(plan.penetrations ?? []).map((penetration) => {
        // The opening across the duct, the wall's depth along it (an oblique crossing's longer zone).
        const half = (penetration.toStationMm - penetration.fromStationMm) / 2;
        const along = penetration.direction;
        const outline = rectangle(sub(penetration.point, scale(along, half)), add(penetration.point, scale(along, half)), along, penetration.opening.widthMm / 2);
        const size = penetration.opening.round ? `Ø${Math.round(penetration.opening.widthMm)}` : `${Math.round(penetration.opening.widthMm)}×${Math.round(penetration.opening.heightMm)}`;
        return {
          outline, fireDamper: penetration.fireDamper, label: `${penetration.mark} · SLV ${size}`,
          labelPoint: add(add(penetration.point, scale(along, half + 40)), scale(normalOf(along), -(penetration.opening.widthMm / 2 + 45))),
        };
      }),
      // A drop's own curb on the roof, round its opening (the drop's height along its heading, its width across).
      ...(plan.roofPenetrations ?? []).flatMap((roof) => {
        if (!roof.curb) return [];
        const along = roof.direction;
        const halfAlong = roof.opening.heightMm / 2 + roof.curb.railMm;
        const halfAcross = roof.opening.widthMm / 2 + roof.curb.railMm;
        const outline = rectangle(sub(roof.point, scale(along, halfAlong)), add(roof.point, scale(along, halfAlong)), along, halfAcross);
        return [{
          outline, fireDamper: false, label: `${roof.mark} · duct curb ${Math.round(2 * halfAcross)}×${Math.round(2 * halfAlong)}`,
          labelPoint: add(add(roof.point, scale(along, halfAlong + 40)), scale(normalOf(along), -(halfAcross + 45))),
        }];
      }),
    ],
    insulationOutlines: insulated.map((entry) => entry.outline),
    insulationStrokes: insulated.map((entry) => entry.strokes),
  };
}

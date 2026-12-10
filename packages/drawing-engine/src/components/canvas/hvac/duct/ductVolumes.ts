/**
 * Duct bodies as boxes, for clash checks against pipes and other ducts. Every
 * piece of a run's fabrication plan becomes one or more oriented boxes along
 * its centreline (arcs, offsets and risers in short segments): outside the
 * sheet and its insulation, width held horizontal. Pipes are the pipe
 * engine's insulated tubes (capsules), so a duct-to-pipe clash is a
 * segment-to-box distance below the tube radius; duct to duct is a
 * separating-axis overlap. Body interference only (not flanges or hangers).
 * Air terminals add their plenum box above the ceiling face.
 *
 * The boxes reach the whole body: where two meet at a bend, each reaches past
 * the joint so their outer faces meet (a square vaned elbow's heel, a radius
 * elbow's outside between its samples, a drop's elbows in their vertical
 * plane); an end cap has its face. The router keeps clear of these solids
 * (ductRouteVolumes), not of boxes round centreline legs.
 */
import type { HvacElement, Point2D } from '../../../../types';
import { activeKeepOutBoxes } from '../buildingRoutingState';
import { activeRoutingSession, memoTable } from '../routingSession';
import { unitConnectionsFor } from '../unitConnections';

import { getDuctRunPlan, type DuctFabricationPlan, type DuctPiece } from './ductFabricationPlanner';
import { frameToWorld, sampleArc } from './ductGeometry';
import { outdoorShare } from './ductInsulation';
import { radiusTakeoffSections, radiusTakeoffShape } from './ductRadiusTakeoff';
import type { DuctDesignSettings } from './ductSettings';
import { smoothYSections, smoothYToPlan, type SmoothYPoint } from './ductSmoothY';
import { isDuctTerminalElement, readDuctTerminalSpec, terminalSpigotPort } from './ductTerminals';
import { ductParentRunId, isDuctElement, readDuctRunSpec, type DuctPoint3 } from './ductTypes';

export interface Vec3 { x: number; y: number; z: number }

export interface DuctBox {
  elementId: string;
  mark: string;
  centre: Vec3;
  /** Unit axes: along the duct, across it (horizontal) and up its section. */
  axisT: Vec3;
  axisN: Vec3;
  axisU: Vec3;
  halfLength: number;
  halfWidth: number;
  halfHeight: number;
  bounds: { minX: number; maxX: number; minY: number; maxY: number; minZ: number; maxZ: number };
}

const sub = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const add = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });
const scale = (a: Vec3, k: number): Vec3 => ({ x: a.x * k, y: a.y * k, z: a.z * k });
const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z;
const cross = (a: Vec3, b: Vec3): Vec3 => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x });
const norm = (a: Vec3) => Math.hypot(a.x, a.y, a.z);

/** An end cap's face past the run's last joint (its panel and flange frame, mm). */
const END_CAP_FACE_MM = 10;

function box(elementId: string, mark: string, a: Vec3, b: Vec3, halfWidth: number, halfHeight: number, across?: Point2D): DuctBox | null {
  const along = sub(b, a);
  const length = norm(along);
  if (length < 1) return null;
  const axisT = scale(along, 1 / length);
  const plan = Math.hypot(axisT.x, axisT.y);
  const n2 = across ?? (plan > 1e-6 ? { x: -axisT.y / plan, y: axisT.x / plan } : { x: 1, y: 0 });
  const axisN: Vec3 = { x: n2.x, y: n2.y, z: 0 };
  const u = cross(axisT, axisN);
  const axisU = scale(u, 1 / (norm(u) || 1));
  const centre = scale(add(a, b), 0.5);
  const halfLength = length / 2;
  // Bounds of the box: each axis contributes |axis component| × half size.
  const extent = (k: 'x' | 'y' | 'z') => Math.abs(axisT[k]) * halfLength + Math.abs(axisN[k]) * halfWidth + Math.abs(axisU[k]) * halfHeight;
  return {
    elementId, mark, centre, axisT, axisN, axisU, halfLength, halfWidth, halfHeight,
    bounds: {
      minX: centre.x - extent('x'), maxX: centre.x + extent('x'),
      minY: centre.y - extent('y'), maxY: centre.y + extent('y'),
      minZ: centre.z - extent('z'), maxZ: centre.z + extent('z'),
    },
  };
}

/**
 * Boxes along a bent centreline, each reaching past its joints by the half-size in the plane of the bend times the
 * tangent of half the turn (at most the half-size, a right angle): two boxes meeting at an angle then meet at their
 * outer faces too, and nothing of the body's outside is left open.
 */
function bentBoxes(elementId: string, mark: string, points: readonly Vec3[], halfWidth: number, halfHeight: number, across?: Point2D): DuctBox[] {
  const reach = (index: number): number => {
    if (index <= 0 || index >= points.length - 1) return 0;
    const a = sub(points[index]!, points[index - 1]!);
    const b = sub(points[index + 1]!, points[index]!);
    const la = norm(a);
    const lb = norm(b);
    if (la < 1 || lb < 1) return 0;
    const cos = Math.max(-1, Math.min(1, dot(a, b) / (la * lb)));
    if (cos > 1 - 1e-9) return 0;
    // (Level bends turn in plan, across the width; any other in a vertical plane, across the height.)
    const half = Math.abs(a.z) < 1e-6 && Math.abs(b.z) < 1e-6 ? halfWidth : halfHeight;
    return Math.min(half, half * Math.tan(Math.acos(cos) / 2));
  };
  const out: DuctBox[] = [];
  for (let index = 1; index < points.length; index += 1) {
    const a = points[index - 1]!;
    const b = points[index]!;
    const length = norm(sub(b, a));
    if (length < 1) continue;
    const t = scale(sub(b, a), 1 / length);
    const next = box(elementId, mark, sub(a, scale(t, reach(index - 1))), add(b, scale(t, reach(index))), halfWidth, halfHeight, across);
    if (next) out.push(next);
  }
  return out;
}

/**
 * A split fitting's body: where its legs part on the main, and each leg to its
 * outlet (a bullhead's outlets are faces of its body). An outlet's branch meets
 * it there, which is no clash (splitContact).
 */
function splitBoxes(elementId: string, piece: DuctPiece, insulationMm: number): DuctBox[] {
  const split = piece.split!;
  const skin = (piece.sheetThicknessMm ?? 1) + insulationMm;
  const main = split.parentSection;
  const widthOf = (section: { widthMm: number; diameterMm?: number }) => section.diameterMm ?? section.widthMm;
  const halfHeight = (main.diameterMm ?? main.heightMm) / 2;
  const z = split.bottomZ + halfHeight;
  const at = (point: Point2D): Vec3 => ({ x: point.x, y: point.y, z });
  const boxes: DuctBox[] = [];
  const body = (a: Point2D, b: Point2D, widthMm: number) => {
    const next = box(elementId, piece.mark, at(a), at(b), widthMm / 2 + skin, halfHeight + skin);
    if (next) boxes.push(next);
  };
  // (A bent leg's two boxes meet at its outer corner too.)
  const bent = (points: Point2D[], widthMm: number) => boxes.push(...bentBoxes(elementId, piece.mark, points.map(at), widthMm / 2 + skin, halfHeight + skin));
  if (split.smooth) {
    // A smooth Y: its neck, short boxes across each leg's sweep from throat to heel (ductSmoothY), each outlet's neck,
    // and a shallower outlet's transition.
    const shape = split.smooth;
    const plan = (point: SmoothYPoint) => smoothYToPlan(split.origin, split.direction, point);
    body(split.origin, plan({ a: shape.neckMm, c: 0 }), widthOf(main));
    const middle = (section: { inner: SmoothYPoint; outer: SmoothYPoint }) => plan({ a: (section.inner.a + section.outer.a) / 2, c: (section.inner.c + section.outer.c) / 2 });
    const span = (section: { inner: SmoothYPoint; outer: SmoothYPoint }) => Math.hypot(section.outer.a - section.inner.a, section.outer.c - section.inner.c);
    for (const sections of smoothYSections(shape, skin, 6)) {
      sections.forEach((section, index) => {
        const before = sections[index - 1];
        const next = before ? box(elementId, piece.mark, at(middle(before)), at(middle(section)), Math.max(span(before), span(section)) / 2, halfHeight + skin) : null;
        if (next) boxes.push(next);
      });
      const last = sections[sections.length - 1]!;
      const branch = split.branches.find((candidate) => candidate.side === last.side);
      const outlet = branch?.transition?.start ?? branch?.outlet.point;
      const next = outlet ? box(elementId, piece.mark, at(middle(last)), at(outlet), span(last) / 2, halfHeight + skin) : null;
      if (next) boxes.push(next);
      if (branch?.transition) body(branch.transition.start, branch.transition.end, Math.max(widthOf(branch.transition.from), widthOf(branch.transition.to)));
    }
    return boxes;
  }
  const reach = split.style === 'bullhead' ? split.depthMm : split.neckMm;
  body(split.origin, { x: split.origin.x + split.direction.x * reach, y: split.origin.y + split.direction.y * reach }, widthOf(main));
  for (const branch of split.branches) {
    if (branch.elbow && branch.taper) {
      bent([branch.elbow.startPoint, branch.elbow.corner, branch.outlet.point], Math.max(widthOf(branch.leg), widthOf(branch.section)));
    } else if (branch.elbow) {
      bent([branch.elbow.startPoint, branch.elbow.corner, branch.elbow.endPoint], widthOf(branch.leg));
    } else if (split.style === 'wye') {
      body(split.origin, branch.outlet.point, Math.max(widthOf(main), widthOf(branch.section)));
    }
    if (branch.transition) body(branch.transition.start, branch.transition.end, Math.max(widthOf(branch.transition.from), widthOf(branch.transition.to)));
  }
  return boxes;
}

/** A radius take-off's body: short boxes across its sweep, the wing past the collar's line included, then its neck. */
function radiusTakeoffBoxes(elementId: string, piece: DuctPiece, insulationMm: number): DuctBox[] {
  const skin = (piece.sheetThicknessMm ?? 1) + insulationMm;
  const shape = radiusTakeoffShape(piece.widthMm, piece.takeoff!.radiusRatio);
  const u = piece.direction;
  const v = piece.takeoff!.parentDirection;
  const at = (a: number, b: number): Vec3 => ({ x: piece.start.x + u.x * a + v.x * b, y: piece.start.y + u.y * a + v.y * b, z: piece.centreZ });
  const sections = radiusTakeoffSections(shape, skin, 6);
  const middle = (section: (typeof sections)[number]) => at((section.inner.a + section.outer.a) / 2, (section.inner.b + section.outer.b) / 2);
  const span = (section: (typeof sections)[number]) => Math.hypot(section.outer.a - section.inner.a, section.outer.b - section.inner.b);
  const halfHeight = piece.heightMm / 2 + skin;
  const boxes: DuctBox[] = [];
  sections.forEach((section, index) => {
    const before = sections[index - 1];
    const next = before ? box(elementId, piece.mark, middle(before), middle(section), Math.max(span(before), span(section)) / 2, halfHeight) : null;
    if (next) boxes.push(next);
  });
  const neck = box(elementId, piece.mark, at(shape.throatMm, 0), at(piece.lengthMm, 0), piece.widthMm / 2 + skin, halfHeight);
  if (neck) boxes.push(neck);
  return boxes;
}

/** A piece's centreline as 3D points, and the width axis to hold (vertical-plane pieces). */
function pieceCentreline(piece: DuctPiece): { points: Vec3[]; across?: Point2D } | null {
  if (piece.kind === 'flex' && piece.flex) {
    // Every few samples along the runout: short boxes hugging the curve.
    const points = piece.flex.points.filter((_, index, all) => index % 4 === 0 || index === all.length - 1);
    return { points };
  }
  if (piece.frame) {
    const frame = piece.frame;
    const across = { x: -frame.heading.y, y: frame.heading.x };
    if (piece.kind === 'elbow' && piece.elbow) {
      const elbow = piece.elbow;
      const local = elbow.style === 'square-vaned' ? [elbow.startPoint, elbow.corner, elbow.endPoint]
        : [elbow.startPoint, ...sampleArc(elbow, elbow.centrelineRadiusMm, 6), elbow.endPoint];
      return { points: local.map((point) => frameToWorld(frame, point)), across };
    }
    if (piece.kind === 'offset' && piece.offset) return { points: piece.offset.centreline.map((point) => frameToWorld(frame, point)), across };
    return null;
  }
  if (piece.vertical) {
    return { points: [{ ...piece.start, z: piece.centreZ }, { ...piece.end, z: piece.endCentreZ }], across: { x: -piece.direction.y, y: piece.direction.x } };
  }
  const at = (point: Point2D, z: number): DuctPoint3 => ({ x: point.x, y: point.y, z });
  if (piece.kind === 'elbow' && piece.elbow) {
    const elbow = piece.elbow;
    const plan = elbow.style === 'square-vaned' ? [elbow.startPoint, elbow.corner, elbow.endPoint]
      : [elbow.startPoint, ...sampleArc(elbow, elbow.centrelineRadiusMm, 6), elbow.endPoint];
    return { points: plan.map((point) => at(point, piece.centreZ)) };
  }
  if (piece.kind === 'offset' && piece.offset) return { points: piece.offset.centreline.map((point) => at(point, piece.centreZ)) };
  if (piece.kind === 'end-cap') {
    return { points: [at(piece.end, piece.centreZ), at({ x: piece.end.x + piece.direction.x * END_CAP_FACE_MM, y: piece.end.y + piece.direction.y * END_CAP_FACE_MM }, piece.centreZ)] };
  }
  if (piece.kind === 'split') return null;
  // A flat-bottom transition: the bigger section, centred on the bigger end.
  const z = piece.kind === 'transition' && !piece.vertical ? piece.bottomZ + Math.max(piece.heightMm, piece.endHeightMm) / 2 : piece.centreZ;
  return { points: [at(piece.start, z), at(piece.end, z)] };
}

const BOX_CACHE = new WeakMap<DuctFabricationPlan, DuctBox[]>();

/** The run's body as boxes (outside the sheet and insulation). Cached per plan. */
export function ductBoxesOf(plan: DuctFabricationPlan): DuctBox[] {
  const cached = BOX_CACHE.get(plan);
  if (cached) return cached;
  const boxes: DuctBox[] = [];
  for (const piece of plan.pieces) {
    if (piece.kind === 'split' && piece.split) {
      boxes.push(...splitBoxes(plan.elementId, piece, plan.insulationMm));
      continue;
    }
    if (piece.kind === 'takeoff' && piece.takeoff?.style === 'radius') {
      boxes.push(...radiusTakeoffBoxes(plan.elementId, piece, plan.insulationMm));
      continue;
    }
    const line = pieceCentreline(piece);
    if (!line) continue;
    const t = piece.sheetThicknessMm ?? 1;
    const round = piece.diameterMm !== undefined;
    const width = round ? Math.max(piece.diameterMm!, piece.endDiameterMm ?? piece.diameterMm!) : Math.max(piece.widthMm, piece.endWidthMm);
    const height = round ? width : Math.max(piece.heightMm, piece.endHeightMm);
    // (Outdoors, its thicker rubber.)
    const insulation = plan.outdoor && outdoorShare(piece, plan.outdoor.toStationMm) > 0 ? plan.outdoor.thicknessMm : plan.insulationMm;
    const skin = piece.kind === 'flex' ? (piece.flex?.jacketMm ?? 0) : t + insulation;
    const halfWidth = width / 2 + skin;
    const halfHeight = height / 2 + skin;
    boxes.push(...bentBoxes(plan.elementId, piece.mark, line.points, halfWidth, halfHeight, line.across));
  }
  BOX_CACHE.set(plan, boxes);
  return boxes;
}

/** An existing duct as the router sees it: a solid's outline in plan (its corners) and its level band. */
export interface DuctRouteVolume {
  id: string;
  corners: Point2D[];
  /** Grown this much all round in plan (a run with no plan: half its width round its legs). */
  padMm: number;
  zMin: number;
  zMax: number;
}

/** A box's eight corners in plan. */
export function planCorners(body: DuctBox): Point2D[] {
  const out: Point2D[] = [];
  for (const t of [-1, 1]) for (const n of [-1, 1]) for (const u of [-1, 1]) {
    out.push({
      x: body.centre.x + body.axisT.x * t * body.halfLength + body.axisN.x * n * body.halfWidth + body.axisU.x * u * body.halfHeight,
      y: body.centre.y + body.axisT.y * t * body.halfLength + body.axisN.y * n * body.halfWidth + body.axisU.y * u * body.halfHeight,
    });
  }
  return out;
}

/**
 * Another duct as the router keeps clear of it: its fabrication solids (ductBoxesOf of its plan: its elbows' sweep,
 * take-offs, splits, runouts, transitions, end cap), sheet and insulation included. A run with no plan (an old
 * straight stub) as boxes round its legs, as before.
 */
export function ductRouteVolumes(element: HvacElement, scene: readonly HvacElement[], settings: DuctDesignSettings): DuctRouteVolume[] {
  const plan = getDuctRunPlan(element, scene, settings);
  if (plan && !plan.spec.legacy) {
    return ductBoxesOf(plan).map((body) => ({ id: element.id, corners: planCorners(body), padMm: 0, zMin: body.bounds.minZ, zMax: body.bounds.maxZ }));
  }
  const spec = readDuctRunSpec(element);
  if (!spec || spec.legacy) return [];
  return spec.legs.map((leg, index) => {
    const a = spec.path[index]!;
    const b = spec.path[index + 1]!;
    return {
      id: element.id, corners: [{ x: a.x, y: a.y }, { x: b.x, y: b.y }], padMm: (leg.diameterMm ?? leg.widthMm) / 2 + spec.insulationThicknessMm,
      zMin: Math.min(a.z, b.z), zMax: Math.max(a.z, b.z) + (leg.diameterMm ?? leg.heightMm),
    };
  });
}

/** An air terminal's plenum box, above its face (the face sits in the ceiling); a grille open to the void has none. */
export function terminalBoxOf(element: HvacElement): DuctBox | null {
  const spec = readDuctTerminalSpec(element);
  if (!spec || spec.openToVoid) return null;
  const radians = ((element.rotation ?? 0) * Math.PI) / 180;
  const axisX = { x: Math.cos(radians), y: Math.sin(radians) };
  const axisY = { x: -Math.sin(radians), y: Math.cos(radians) };
  const centre = {
    x: element.position.x + element.width / 2,
    y: element.position.y + element.depth / 2,
    z: element.elevation + spec.faceHeightMm + spec.plenumHeightMm / 2,
  };
  const half = spec.plenumWidthMm / 2;
  return box(element.id, 'plenum box',
    { x: centre.x - axisX.x * half, y: centre.y - axisX.y * half, z: centre.z },
    { x: centre.x + axisX.x * half, y: centre.y + axisX.y * half, z: centre.z },
    spec.plenumDepthMm / 2, spec.plenumHeightMm / 2, axisY);
}

/** Terminal face, plenum and projecting neck share the renderer's local frame. */
export function terminalBoxesOf(element: HvacElement): DuctBox[] {
  const spec = readDuctTerminalSpec(element);
  const plenum = terminalBoxOf(element);
  if (!spec || !plenum) return [];
  const centre = { ...plenum.centre, z: element.elevation + spec.faceHeightMm / 2 };
  const half = spec.faceWidthMm / 2;
  const face = box(element.id, 'terminal face', add(centre, scale(plenum.axisT, -half)),
    add(centre, scale(plenum.axisT, half)), spec.faceDepthMm / 2, spec.faceHeightMm / 2, plenum.axisN);
  const port = terminalSpigotPort(element);
  const neck = port ? box(element.id, 'terminal neck',
    { x: port.lip.x - port.normal.x * spec.spigotLengthMm, y: port.lip.y - port.normal.y * spec.spigotLengthMm, z: port.lip.z },
    port.lip, spec.neckDiameterMm / 2, spec.neckDiameterMm / 2) : null;
  return [plenum, ...face ? [face] : [], ...neck ? [neck] : []];
}

/** Equipment casing envelope in world mm, rotated about its footprint centre.
 * Port fittings, service-access zones and branch-kit fittings need their own
 * geometry; a branch kit's nominal placement box is not its physical body.
 * A unit with maker data is its casing (unitConnections.ts): its catalogue
 * footprint also spans the stubs, hose and hanger plates its pipes leave by. */
export function equipmentBoxOf(element: HvacElement): DuctBox | null {
  if (['duct', 'diffuser', 'return-grille', 'refrigerant-pipe', 'refrigerant-pipe-pair',
    'condensate-pipe', 'condensate-gully', 'refrigerant-branch-kit'].includes(element.type)) return null;
  if (![element.width, element.depth, element.height, element.elevation, element.position.x, element.position.y].every(Number.isFinite)
    || element.width <= 0 || element.depth <= 0 || element.height <= 0) return null;
  const angle = (element.rotation ?? 0) * Math.PI / 180;
  const along = { x: Math.cos(angle), y: Math.sin(angle), z: 0 };
  const across = { x: -along.y, y: along.x };
  const casing = unitConnectionsFor(element)?.casing ?? { centre: { x: 0, y: 0 }, width: element.width, depth: element.depth };
  const centre = {
    x: element.position.x + element.width / 2 + casing.centre.x * along.x + casing.centre.y * across.x,
    y: element.position.y + element.depth / 2 + casing.centre.x * along.y + casing.centre.y * across.y,
    z: element.elevation + element.height / 2,
  };
  return box(element.id, 'equipment casing', add(centre, scale(along, -casing.width / 2)),
    add(centre, scale(along, casing.width / 2)), casing.depth / 2, element.height / 2, across);
}

// In an Auto route run an element's bodies are kept: each is a function of the element alone (routingSession.ts).
const TERMINAL_BOXES = memoTable<HvacElement, DuctBox[]>('terminal boxes');
const EQUIPMENT_BOXES = memoTable<HvacElement, DuctBox | null>('equipment boxes');

export function equipmentBoxesInScene(elements: readonly HvacElement[]): DuctBox[] {
  const session = activeRoutingSession();
  return elements.flatMap(element => {
    const body = session ? session.memo(EQUIPMENT_BOXES, element, '', () => equipmentBoxOf(element)) : equipmentBoxOf(element);
    return body ? [body] : [];
  });
}

/** Every duct body and air-terminal box in the scene (the pipe engine's obstacles). */
export function ductBoxesInScene(elements: readonly HvacElement[], settings: DuctDesignSettings): DuctBox[] {
  const boxes: DuctBox[] = [];
  const session = activeRoutingSession();
  for (const element of elements) {
    if (isDuctTerminalElement(element)) {
      boxes.push(...(session ? session.memo(TERMINAL_BOXES, element, '', () => terminalBoxesOf(element)) : terminalBoxesOf(element)));
      continue;
    }
    if (!isDuctElement(element)) continue;
    const plan = getDuctRunPlan(element, elements, settings);
    if (plan) boxes.push(...ductBoxesOf(plan));
  }
  return boxes;
}

/**
 * Shared physical envelopes for pipe, drain and duct coordination. In an Auto route run with a building, its
 * keep-outs too (buildingRoutingState.ts): where the roof comes lower, or a ceiling sits higher, than the void.
 */
export function solidBoxesInScene(elements: readonly HvacElement[], settings: DuctDesignSettings): DuctBox[] {
  const building = activeKeepOutBoxes();
  return building.length
    ? [...ductBoxesInScene(elements, settings), ...equipmentBoxesInScene(elements), ...building]
    : [...ductBoxesInScene(elements, settings), ...equipmentBoxesInScene(elements)];
}

function boundsOverlap(a: DuctBox['bounds'], b: DuctBox['bounds'], margin = 0): boolean {
  return a.minX <= b.maxX + margin && b.minX <= a.maxX + margin && a.minY <= b.maxY + margin && b.minY <= a.maxY + margin
    && a.minZ <= b.maxZ + margin && b.minZ <= a.maxZ + margin;
}

/** Distance from a point to the box (0 inside). */
export function pointBoxDistance(point: Vec3, target: DuctBox): number {
  const d = sub(point, target.centre);
  const outside = (value: number, half: number) => Math.max(0, Math.abs(value) - half);
  return Math.hypot(outside(dot(d, target.axisT), target.halfLength), outside(dot(d, target.axisN), target.halfWidth), outside(dot(d, target.axisU), target.halfHeight));
}

/**
 * Exact distance from a segment to an oriented box. In box coordinates the
 * squared distance is sum(max(abs(a_i + t*d_i) - h_i, 0)^2). Its active terms
 * change only at the six slab crossings. On each interval its derivative is
 * linear, so its stationary point and endpoints give the exact minimum.
 */
export function segmentBoxDistance(a: Vec3, b: Vec3, target: DuctBox): { distance: number; point: Vec3 } {
  const axes = [target.axisT, target.axisN, target.axisU];
  const half = [target.halfLength, target.halfWidth, target.halfHeight];
  const origin = axes.map(axis => dot(sub(a, target.centre), axis));
  const delta = axes.map(axis => dot(sub(b, a), axis));
  const cuts = [0, 1];
  for (let axis = 0; axis < 3; axis += 1) {
    if (Math.abs(delta[axis]!) < 1e-12) continue;
    for (const sign of [-1, 1]) {
      const t = (sign * half[axis]! - origin[axis]!) / delta[axis]!;
      if (t > 0 && t < 1) cuts.push(t);
    }
  }
  cuts.sort((x, y) => x - y);
  let bestT = 0;
  let bestSquared = Number.POSITIVE_INFINITY;
  const consider = (t: number) => {
    const squared = origin.reduce((sum, value, axis) => sum + Math.max(0, Math.abs(value + t * delta[axis]!) - half[axis]!) ** 2, 0);
    if (squared < bestSquared) { bestSquared = squared; bestT = t; }
  };
  cuts.forEach(consider);
  for (let index = 1; index < cuts.length; index += 1) {
    const lo = cuts[index - 1]!; const hi = cuts[index]!; const middle = (lo + hi) / 2;
    let numerator = 0; let denominator = 0;
    for (let axis = 0; axis < 3; axis += 1) {
      const value = origin[axis]! + middle * delta[axis]!;
      if (Math.abs(value) <= half[axis]!) continue;
      numerator += delta[axis]! * (origin[axis]! - Math.sign(value) * half[axis]!);
      denominator += delta[axis]! ** 2;
    }
    if (denominator > 0) consider(Math.max(lo, Math.min(hi, -numerator / denominator)));
  }
  return { distance: Math.sqrt(bestSquared), point: add(a, scale(sub(b, a), bestT)) };
}

/** Separating-axis overlap of two boxes (penetration beyond `toleranceMm`). */
export function boxesOverlap(a: DuctBox, b: DuctBox, toleranceMm = 1): boolean {
  if (!boundsOverlap(a.bounds, b.bounds, -toleranceMm)) return false;
  const axesA = [a.axisT, a.axisN, a.axisU];
  const axesB = [b.axisT, b.axisN, b.axisU];
  const halfA = [a.halfLength, a.halfWidth, a.halfHeight];
  const halfB = [b.halfLength, b.halfWidth, b.halfHeight];
  const d = sub(b.centre, a.centre);
  const candidates: Vec3[] = [...axesA, ...axesB];
  for (const u of axesA) for (const v of axesB) {
    const c = cross(u, v);
    if (norm(c) > 1e-6) candidates.push(scale(c, 1 / norm(c)));
  }
  for (const axis of candidates) {
    const ra = axesA.reduce((total, u, index) => total + halfA[index]! * Math.abs(dot(u, axis)), 0);
    const rb = axesB.reduce((total, v, index) => total + halfB[index]! * Math.abs(dot(v, axis)), 0);
    if (Math.abs(dot(d, axis)) >= ra + rb - toleranceMm) return false;
  }
  return true;
}

export interface DuctClash {
  /** The duct run or air terminal whose solid envelope is obstructed. */
  ductId: string;
  mark: string;
  otherId: string;
  /** `self`: a run crossing itself (`otherId` is the run, `otherMark` the piece it crosses). */
  kind: 'pipe' | 'duct' | 'terminal' | 'equipment' | 'self';
  service?: string;
  otherMark?: string;
  point: Vec3;
}

/** A clash in a sentence, as Auto duct and the sizing report it ("S-004 crosses R-01 of its own run."). */
export function clashMessage(clash: DuctClash): string {
  if (clash.kind === 'self') return `${clash.mark} crosses ${clash.otherMark ?? 'another piece'} of its own run.`;
  if (clash.kind === 'duct') return `${clash.mark} runs through ${clash.otherMark ? `${clash.otherMark} of ` : ''}another duct.`;
  return `${clash.mark} clashes with ${clash.kind === 'pipe' ? `a ${clash.service ?? 'pipe'}` : clash.kind === 'terminal' ? 'an air terminal' : 'an equipment casing'}.`;
}

/** What a clash crosses, as a check's title says it. */
export function clashTitle(kind: DuctClash['kind'] | null | undefined): string {
  switch (kind) {
    case 'duct': return 'Duct crosses duct';
    case 'self': return 'Duct crosses itself';
    case 'pipe': return 'Duct crosses a pipe';
    case 'terminal': return 'Duct crosses an air terminal';
    case 'equipment': return 'Duct crosses equipment';
    default: return 'Duct clash';
  }
}

/**
 * Where a run crosses itself: its pieces against its own pieces further
 * along, leaving out the piece each is joined to (a piece's own boxes never
 * meet: a flexible runout's curve is the bend check's). The later piece and
 * the one it crosses; null where the run keeps clear of itself.
 */
function selfCrossing(plan: DuctFabricationPlan, boxes: readonly DuctBox[]): { box: DuctBox; other: DuctBox } | null {
  const order = new Map(plan.pieces.map((piece, index) => [piece.mark, index]));
  for (let i = 0; i < boxes.length; i += 1) {
    const a = order.get(boxes[i]!.mark);
    if (a === undefined) continue;
    for (let j = i + 1; j < boxes.length; j += 1) {
      const b = order.get(boxes[j]!.mark);
      if (b === undefined || Math.abs(a - b) <= 1) continue;
      if (boxesOverlap(boxes[i]!, boxes[j]!)) return a < b ? { box: boxes[j]!, other: boxes[i]! } : { box: boxes[i]!, other: boxes[j]! };
    }
  }
  return null;
}

/** Only the planned attachment may overlap its parent; downstream loops remain solid. */
function attachmentContact(plan: DuctFabricationPlan, candidate: DuctBox, parentId: string): boolean {
  if (ductParentRunId(plan.spec) !== parentId || !plan.tap) return false;
  const piece = plan.pieces.find(item => item.mark === candidate.mark);
  const start = plan.spec.path[0];
  return piece?.kind === 'takeoff' && !!start
    && Math.hypot(start.x - plan.tap.wallPoint.x, start.y - plan.tap.wallPoint.y) <= 5;
}

/** A split's body and the first piece of a branch off it: they meet at the outlet. */
function splitContact(parent: DuctFabricationPlan, parentBox: DuctBox, child: DuctFabricationPlan, childBox: DuctBox): boolean {
  return child.spec.start.kind === 'split-branch' && ductParentRunId(child.spec) === parent.elementId
    && parent.pieces.find((piece) => piece.mark === parentBox.mark)?.kind === 'split' && child.pieces[0]?.mark === childBox.mark;
}

/** Carve only the initial straight collar corridor out of its owning casing.
 * A connected run coming back through that same unit is still an obstruction. */
function afterUnitCollar(candidate: DuctBox, plan: DuctFabricationPlan, body: DuctBox): DuctBox | null {
  const port = plan.startPort;
  if (!port || port.unitId !== body.elementId || plan.spec.start.kind !== 'unit-port') return candidate;
  const piece = plan.pieces.find(item => item.mark === candidate.mark);
  if (piece?.legIndex !== 0 || piece.widthMm > port.widthMm + 1 || piece.heightMm > port.heightMm + 1) return candidate;
  const normal = { ...port.normal, z: 0 };
  if (dot(candidate.axisT, normal) < 1 - 1e-8) return candidate;
  const start = add(candidate.centre, scale(candidate.axisT, -candidate.halfLength));
  const startStation = dot(sub(start, port.lip), normal);
  if (startStation < -1 || norm(sub(sub(start, port.lip), scale(normal, startStation))) > 1) return candidate;
  const axes = [body.axisT, body.axisN, body.axisU];
  const halves = [body.halfLength, body.halfWidth, body.halfHeight];
  let exit = Number.POSITIVE_INFINITY;
  for (let index = 0; index < axes.length; index += 1) {
    const coordinate = dot(sub(port.lip, body.centre), axes[index]!);
    if (Math.abs(coordinate) > halves[index]! + 1) return candidate;
    const advance = dot(normal, axes[index]!);
    if (Math.abs(advance) > 1e-8) exit = Math.min(exit, (Math.sign(advance) * halves[index]! - coordinate) / advance);
  }
  // A stored port buried deeper than its actual collar is not an intentional
  // connection through the casing, even when it belongs to this unit.
  if (!Number.isFinite(exit) || exit > port.collarDepthMm + 1 || exit <= startStation) return candidate;
  const trim = Math.min(candidate.halfLength * 2, exit - startStation);
  return box(candidate.elementId, candidate.mark, add(start, scale(normal, trim)),
    add(candidate.centre, scale(candidate.axisT, candidate.halfLength)), candidate.halfWidth, candidate.halfHeight, candidate.axisN);
}

/**
 * Every duct body clash in the scene: against the pipe engine's insulated
 * tubes (refrigerant and condensate), against other duct runs, and against
 * terminal and equipment bodies. Explicit connections receive local socket
 * allowances, never a blanket exemption for the connected elements.
 */
export function findDuctClashes(
  elements: readonly HvacElement[],
  settings: DuctDesignSettings,
  pipeLanes: ReadonlyArray<{ elementId: string; service: string; radiusMm: number; segments: ReadonlyArray<{ a: Vec3; b: Vec3 }> }>,
): DuctClash[] {
  const ducts = elements.filter(isDuctElement);
  const terminals = new Map<string, DuctBox[]>();
  for (const element of elements) {
    if (isDuctTerminalElement(element)) terminals.set(element.id, terminalBoxesOf(element));
  }
  if (ducts.length === 0 && terminals.size === 0) return [];
  const boxesByRun = new Map<string, DuctBox[]>();
  const plansByRun = new Map<string, DuctFabricationPlan>();
  for (const duct of ducts) {
    const plan = getDuctRunPlan(duct, elements, settings);
    if (plan) { boxesByRun.set(duct.id, ductBoxesOf(plan)); plansByRun.set(duct.id, plan); }
  }
  const clashes: DuctClash[] = [];
  const seen = new Set<string>();
  const bodies: Array<[string, DuctBox[]]> = [...boxesByRun, ...terminals];
  for (const [ductId, boxes] of bodies) {
    for (const lane of pipeLanes) {
      const key = `${ductId}|${lane.elementId}`;
      for (const target of boxes) {
        if (seen.has(key)) break;
        for (const segment of lane.segments) {
          const sb = {
            minX: Math.min(segment.a.x, segment.b.x) - lane.radiusMm, maxX: Math.max(segment.a.x, segment.b.x) + lane.radiusMm,
            minY: Math.min(segment.a.y, segment.b.y) - lane.radiusMm, maxY: Math.max(segment.a.y, segment.b.y) + lane.radiusMm,
            minZ: Math.min(segment.a.z, segment.b.z) - lane.radiusMm, maxZ: Math.max(segment.a.z, segment.b.z) + lane.radiusMm,
          };
          if (!boundsOverlap(target.bounds, sb)) continue;
          const hit = segmentBoxDistance(segment.a, segment.b, target);
          if (hit.distance < lane.radiusMm - 0.5) {
            seen.add(key);
            clashes.push({ ductId, mark: target.mark, otherId: lane.elementId, kind: 'pipe', service: lane.service, point: hit.point });
            break;
          }
        }
      }
    }
  }
  // A run that doubles back over itself, or crosses itself.
  for (const [runId, boxes] of boxesByRun) {
    const crossing = selfCrossing(plansByRun.get(runId)!, boxes);
    if (crossing) {
      clashes.push({
        ductId: runId, mark: crossing.box.mark, otherId: runId, otherMark: crossing.other.mark, kind: 'self',
        point: scale(add(crossing.box.centre, crossing.other.centre), 0.5),
      });
    }
  }
  const runs = [...boxesByRun.keys()];
  for (let i = 0; i < runs.length; i += 1) {
    for (let j = i + 1; j < runs.length; j += 1) {
      const a = ducts.find((duct) => duct.id === runs[i])!;
      const b = ducts.find((duct) => duct.id === runs[j])!;
      search: for (const boxA of boxesByRun.get(a.id)!) {
        for (const boxB of boxesByRun.get(b.id)!) {
          // (Whether they meet at all first: their bounds nearly always say no, and the contacts below only excuse one.)
          if (!boxesOverlap(boxA, boxB)) continue;
          if (attachmentContact(plansByRun.get(a.id)!, boxA, b.id) || attachmentContact(plansByRun.get(b.id)!, boxB, a.id)) continue;
          if (splitContact(plansByRun.get(a.id)!, boxA, plansByRun.get(b.id)!, boxB) || splitContact(plansByRun.get(b.id)!, boxB, plansByRun.get(a.id)!, boxA)) continue;
          clashes.push({ ductId: a.id, mark: boxA.mark, otherId: b.id, otherMark: boxB.mark, kind: 'duct', point: scale(add(boxA.centre, boxB.centre), 0.5) });
          break search;
        }
      }
    }
  }
  for (const [runId, boxes] of boxesByRun) {
    const end = readDuctRunSpec(ducts.find((duct) => duct.id === runId)!)?.end;
    for (const [terminalId, terminalBodies] of terminals) {
      const serves = end?.kind === 'terminal' && end.terminalId === terminalId;
      for (const body of terminalBodies) {
        // The run meets the projecting socket, not the entire plenum or face.
        // Its final centreline ends at the neck lip, so only the final piece
        // (including a flexible runout) may share that connection envelope.
        const lastMark = plansByRun.get(runId)?.pieces.at(-1)?.mark;
        const hit = boxes.find(candidate => !(serves && body.mark === 'terminal neck' && candidate.mark === lastMark) && boxesOverlap(candidate, body));
        if (hit) { clashes.push({ ductId: runId, mark: hit.mark, otherId: terminalId, kind: 'terminal', point: scale(add(hit.centre, body.centre), 0.5) }); break; }
      }
    }
  }
  const equipment = equipmentBoxesInScene(elements);
  for (const [runId, boxes] of boxesByRun) {
    for (const body of equipment) {
      const plan = plansByRun.get(runId)!;
      const hit = boxes.find(candidate => { const outside = afterUnitCollar(candidate, plan, body); return outside && boxesOverlap(outside, body); });
      if (hit) clashes.push({ ductId: runId, mark: hit.mark, otherId: body.elementId, kind: 'equipment', point: scale(add(hit.centre, body.centre), 0.5) });
    }
  }
  const terminalEntries = [...terminals];
  for (let index = 0; index < terminalEntries.length; index += 1) {
    const [terminalId, boxes] = terminalEntries[index]!;
    const otherBodies: Array<[string, DuctBox[], 'equipment' | 'terminal']> = [
      ...equipment.map((body): [string, DuctBox[], 'equipment'] => [body.elementId, [body], 'equipment']),
      ...terminalEntries.slice(index + 1).map(([id, bodies]): [string, DuctBox[], 'terminal'] => [id, bodies, 'terminal']),
    ];
    for (const [otherId, bodies, kind] of otherBodies) {
      const hit = boxes.find(candidate => bodies.some(body => boxesOverlap(candidate, body)));
      if (hit) clashes.push({ ductId: terminalId, mark: hit.mark, otherId, kind, point: hit.centre });
    }
  }
  return clashes;
}

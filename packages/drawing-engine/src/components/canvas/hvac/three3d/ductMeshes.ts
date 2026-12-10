/**
 * 3D meshes for a duct run, read from the same fabrication plan the plan view
 * and the BOM use: every straight section, elbow and connector as a
 * rectangular sweep, a flange frame at every joint (TDC, Ductmate or angle),
 * the fabric band of the flexible connector and the end cap, each fire damper
 * (its sleeve, casing and access door) and the sleeve collars at the faces of
 * every wall the run passes through.
 *
 * World space (model millimetres, z up), like the condensate meshes; no CSG.
 * Geometry is merged per material so a run is a handful of meshes; materials
 * are shared and unowned, geometry is never shared (the lifecycle disposes it).
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

import type { HvacElement, Point2D } from '../../../../types';
import { tapAttachment, type SplitFittingGeometry } from '../duct/ductBranches';
import type { DuctElbow, DuctFabricationPlan, DuctJoint, DuctPiece } from '../duct/ductFabricationPlanner';
import { ATTENUATOR_CASING_MM, getDuctRunPlan } from '../duct/ductFabricationPlanner';
import { FLEX_HANGER_WIRE_DIAMETER_MM, FLEX_RULES, flexPointAt, flexSupportStations, saggedFlexPoints } from '../duct/ductFlex';
import { frameToWorld, sampleArc } from '../duct/ductGeometry';
import { flangeProjectionMm, outdoorShare, pieceInsulated } from '../duct/ductInsulation';
import { ductBranchesOf } from '../duct/ductNetwork';
import { radiusTakeoffSections, radiusTakeoffShape, type TakeoffPoint } from '../duct/ductRadiusTakeoff';
import { wyeLegLengthMm } from '../duct/ductRoundFittings';
import { resolveDuctSettings, type DuctDesignSettings } from '../duct/ductSettings';
import { smoothYCapPlates, smoothYOutline, smoothYToPlan } from '../duct/ductSmoothY';
import { squareToRoundTriangles, type SquareToRoundInput } from '../duct/ductSquareToRound';
import { DUCT_BAND_RADIAL_OFFSET_MM, getDuctSupportPlan, type DuctSupportPlan } from '../duct/ductSupports';
import type { DuctLeg, DuctPoint3 } from '../duct/ductTypes';

export const DUCT_3D_COLORS = {
  galvanised: '#b9c3cc',
  galvanisedError: '#e3a3a3',
  flange: '#8995a1',
  angle: '#5f6b77',
  fabric: '#34383e',
  cap: '#a6b1bb',
  damper: '#e2a42b',
  flexJacket: '#cdd2d7',
  support: '#6d5a45',
  rod: '#8a8f96',
  insulation: '#1f2226',
  /** A rubber box over a flange, a shade lighter than the duct's rubber so it reads. */
  flangeBox: '#2c3036',
  /** A load-bearing insert between a hanger's bar and the duct (dense foam or hardwood). */
  insert: '#b08d57',
  /** Aluminium cladding over the rubber outdoors (brighter than the galvanised sheet), and its laps, darker so they read. */
  cladding: '#e4e8ec',
  claddingLap: '#b4bcc5',
  fireDamper: '#c2410c',
  sleeve: '#78716c',
  accessDoor: '#94a3b8',
  attenuator: '#64748b',
  /** An open end left by deleted pieces (the plan's amber mark). */
  openEnd: '#d97706',
} as const;

/** The band round an open socket: its depth along the duct and its bars' thickness (mm). */
const OPEN_END_BAND_MM = 40;
const OPEN_END_BAR_MM = 22;

/**
 * Open ends left by deleted pieces (or by what they hung from going): an amber
 * band round each open socket, as the plan marks it, so a gap reads in 3D too.
 */
function addOpenEndMeshes(spec: DuctFabricationPlan['spec'], push: MeshPush): void {
  const amber = material(DUCT_3D_COLORS.openEnd, 0, 0.45);
  const ends: Array<{ at: DuctPoint3; next: DuctPoint3; section: DuctLeg }> = [];
  const marked = (end: DuctFabricationPlan['spec']['start']) => end.kind === 'open' && (Boolean(end.gap) || end.orphaned === true);
  if (marked(spec.start) && spec.path.length >= 2) {
    const socket = spec.start.kind === 'open' ? spec.start.socket : undefined;
    ends.push({ at: spec.path[0]!, next: spec.path[1]!, section: socket ?? spec.legs[0]! });
  }
  if (marked(spec.end) && spec.path.length >= 2) {
    ends.push({ at: spec.path[spec.path.length - 1]!, next: spec.path[spec.path.length - 2]!, section: spec.legs[spec.legs.length - 1]! });
  }
  for (const { at, next, section } of ends) {
    const plan = Math.hypot(next.x - at.x, next.y - at.y);
    if (plan < 1) continue; // a riser's end: its band would stand flat (not drawn)
    // Along the duct from the open end, so the band sits on the duct's last few centimetres.
    const axis = { x: (next.x - at.x) / plan, y: (next.y - at.y) / plan };
    const centre = new THREE.Vector3(at.x + axis.x * (OPEN_END_BAND_MM / 2), at.y + axis.y * (OPEN_END_BAND_MM / 2), at.z + (section.diameterMm ?? section.heightMm) / 2);
    if (section.diameterMm !== undefined) {
      const radius = section.diameterMm / 2 + OPEN_END_BAR_MM / 2;
      push('duct-open-ends', amber, sweepCircularRings([
        { point: { x: at.x, y: at.y }, z: centre.z, radius },
        { point: { x: at.x + axis.x * OPEN_END_BAND_MM, y: at.y + axis.y * OPEN_END_BAND_MM }, z: centre.z, radius },
      ]));
      continue;
    }
    const n = { x: -axis.y, y: axis.x };
    const halfW = section.widthMm / 2 + OPEN_END_BAR_MM / 2;
    const halfH = section.heightMm / 2 + OPEN_END_BAR_MM / 2;
    const offset = (across: number, up: number) => new THREE.Vector3(centre.x + n.x * across, centre.y + n.y * across, centre.z + up);
    push('duct-open-ends', amber, orientedBox(offset(0, halfH), axis, OPEN_END_BAND_MM, 2 * halfW + OPEN_END_BAR_MM, OPEN_END_BAR_MM));
    push('duct-open-ends', amber, orientedBox(offset(0, -halfH), axis, OPEN_END_BAND_MM, 2 * halfW + OPEN_END_BAR_MM, OPEN_END_BAR_MM));
    push('duct-open-ends', amber, orientedBox(offset(halfW, 0), axis, OPEN_END_BAND_MM, OPEN_END_BAR_MM, 2 * halfH - OPEN_END_BAR_MM));
    push('duct-open-ends', amber, orientedBox(offset(-halfW, 0), axis, OPEN_END_BAND_MM, OPEN_END_BAR_MM, 2 * halfH - OPEN_END_BAR_MM));
  }
}

const MATERIALS = new Map<string, THREE.MeshStandardMaterial>();

function material(color: string, metalness: number, roughness: number): THREE.MeshStandardMaterial {
  const key = `${color}|${metalness}|${roughness}`;
  let cached = MATERIALS.get(key);
  if (!cached) {
    cached = new THREE.MeshStandardMaterial({ color, metalness, roughness, side: THREE.DoubleSide });
    MATERIALS.set(key, cached);
  }
  return cached;
}

/** Plan path of a piece's centreline (necks included). */
function piecePath(piece: DuctPiece): Point2D[] {
  if (piece.kind === 'elbow' && piece.elbow) {
    const elbow = piece.elbow;
    if (elbow.style === 'radius') {
      return [elbow.startPoint, ...sampleArc(elbow, elbow.centrelineRadiusMm, 12), elbow.endPoint];
    }
    return [elbow.startPoint, elbow.corner, elbow.endPoint];
  }
  if (piece.kind === 'offset' && piece.offset) return [...piece.offset.centreline];
  return [piece.start, piece.end];
}

function dedupe(points: Point2D[]): Point2D[] {
  return points.filter((point, index) => index === 0 || Math.hypot(point.x - points[index - 1]!.x, point.y - points[index - 1]!.y) > 1e-3);
}

export interface DuctSweepRing {
  point: Point2D;
  /** Plan direction the ring's width is measured along. */
  normal: Point2D;
  halfWidth: number;
  halfHeight: number;
  centreZ: number;
}

/** Open rectangular shell through explicit sections (lofts for transitions and shoes). */
export function sweepRectangularRings(rings: DuctSweepRing[]): THREE.BufferGeometry | null {
  if (rings.length < 2) return null;
  const corners = rings.map((ring) => {
    const side = (sign: number, up: number) => new THREE.Vector3(
      ring.point.x + ring.normal.x * ring.halfWidth * sign, ring.point.y + ring.normal.y * ring.halfWidth * sign, ring.centreZ + up * ring.halfHeight,
    );
    return [side(1, 1), side(-1, 1), side(-1, -1), side(1, -1)];
  });
  return shellFromCorners(corners);
}

function shellFromCorners(rings: THREE.Vector3[][], faces = [0, 1, 2, 3]): THREE.BufferGeometry {
  const positions: number[] = [];
  const pushQuad = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3) => {
    positions.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z, a.x, a.y, a.z, c.x, c.y, c.z, d.x, d.y, d.z);
  };
  for (let index = 1; index < rings.length; index += 1) {
    const r0 = rings[index - 1]!;
    const r1 = rings[index]!;
    for (const face of faces) {
      const next = (face + 1) % 4;
      pushQuad(r0[face]!, r0[next]!, r1[next]!, r1[face]!);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.computeVertexNormals();
  return geometry;
}

export interface DuctPanelOpening {
  /** Coordinates in the panel plane, relative to its centre. */
  centre: Point2D;
  widthMm: number;
  heightMm: number;
  round?: boolean;
}

/** A sheet in XY with actual openings, triangulated without a solid CSG model. */
export function rectangularDuctPanel(widthMm: number, heightMm: number, openings: DuctPanelOpening[] = []): THREE.BufferGeometry {
  const halfWidth = widthMm / 2;
  const halfHeight = heightMm / 2;
  const sheet = new THREE.Shape();
  sheet.moveTo(-halfWidth, -halfHeight);
  sheet.lineTo(halfWidth, -halfHeight);
  sheet.lineTo(halfWidth, halfHeight);
  sheet.lineTo(-halfWidth, halfHeight);
  sheet.closePath();
  const accepted: DuctPanelOpening[] = [];
  for (const opening of openings) {
    const { centre, widthMm: width, heightMm: height } = opening;
    // Out-of-bounds fittings remain visible as their uncut parent;
    // fabrication validation reports them instead of inventing a connection.
    if (width <= 0 || height <= 0 || Math.abs(centre.x) + width / 2 >= halfWidth
      || Math.abs(centre.y) + height / 2 >= halfHeight) continue;
    if (accepted.some((other) => Math.abs(centre.x - other.centre.x) < (width + other.widthMm) / 2
      && Math.abs(centre.y - other.centre.y) < (height + other.heightMm) / 2)) continue;
    const hole = new THREE.Path();
    if (opening.round) {
      for (let index = 0; index < ROUND_SEGMENTS; index += 1) {
        const angle = -index * Math.PI * 2 / ROUND_SEGMENTS;
        const x = centre.x + Math.cos(angle) * width / 2;
        const y = centre.y + Math.sin(angle) * height / 2;
        if (index === 0) hole.moveTo(x, y);
        else hole.lineTo(x, y);
      }
    } else {
      hole.moveTo(centre.x - width / 2, centre.y - height / 2);
      hole.lineTo(centre.x - width / 2, centre.y + height / 2);
      hole.lineTo(centre.x + width / 2, centre.y + height / 2);
      hole.lineTo(centre.x + width / 2, centre.y - height / 2);
    }
    hole.closePath();
    sheet.holes.push(hole);
    accepted.push(opening);
  }
  return new THREE.ShapeGeometry(sheet);
}

interface RectangularTakeoffOpening {
  legIndex: number;
  side: 1 | -1;
  centre: Point2D;
  centreZ: number;
  widthMm: number;
  heightMm: number;
  round: boolean;
}

function rectangularTakeoffOpenings(plan: DuctFabricationPlan, scene: HvacElement[], settings: DuctDesignSettings): RectangularTakeoffOpening[] {
  return ductBranchesOf(plan.elementId, scene).flatMap((branch) => {
    if (branch.start.kind !== 'tap') return [];
    const section = plan.spec.legs[branch.start.legIndex];
    const child = branch.spec.legs[0];
    if (!section || section.diameterMm !== undefined || !child) return [];
    const sheet = plan.constructionByLeg[branch.start.legIndex]?.sheetThicknessMm ?? 1;
    const tap = tapAttachment(plan.spec, branch.start, child, sheet, settings);
    if (!tap) return [];
    // A radius take-off's heel meets the wall short of the far cheek: the hole ends there.
    const heelIn = tap.heelInMm ?? 0;
    const width = tap.openingToMm - tap.openingFromMm - heelIn;
    const height = tap.openingDiameterMm ?? child.heightMm;
    return [{
      legIndex: branch.start.legIndex, side: branch.start.side,
      centre: {
        x: tap.wallPoint.x - tap.parentDirection.x * (tap.leadInMm + heelIn) / 2,
        y: tap.wallPoint.y - tap.parentDirection.y * (tap.leadInMm + heelIn) / 2,
      },
      centreZ: tap.bottomZ + height / 2, widthMm: width, heightMm: height, round: tap.openingDiameterMm !== null,
    }];
  });
}

/** Keep the roof and floor, cutting only the side wall at a planned takeoff. */
function rectangularStraightWithOpenings(piece: DuctPiece, t: number, openings: RectangularTakeoffOpening[]): THREE.BufferGeometry | null {
  const d = piece.direction;
  const n = { x: -d.y, y: d.x };
  const mid = { x: (piece.start.x + piece.end.x) / 2, y: (piece.start.y + piece.end.y) / 2 };
  const length = Math.hypot(piece.end.x - piece.start.x, piece.end.y - piece.start.y);
  const local = openings.filter((opening) => opening.legIndex === piece.legIndex).map((opening) => ({
    ...opening, along: (opening.centre.x - mid.x) * d.x + (opening.centre.y - mid.y) * d.y,
  })).filter((opening) => Math.abs(opening.along) + opening.widthMm / 2 < length / 2
    && Math.abs(opening.centreZ - piece.centreZ) + opening.heightMm / 2 < piece.heightMm / 2 + t);
  if (!local.length) return null;
  const halfWidth = piece.widthMm / 2 + t;
  const halfHeight = piece.heightMm / 2 + t;
  const rings = [piece.start, piece.end].map((point) => [
    new THREE.Vector3(point.x + n.x * halfWidth, point.y + n.y * halfWidth, piece.centreZ + halfHeight),
    new THREE.Vector3(point.x - n.x * halfWidth, point.y - n.y * halfWidth, piece.centreZ + halfHeight),
    new THREE.Vector3(point.x - n.x * halfWidth, point.y - n.y * halfWidth, piece.centreZ - halfHeight),
    new THREE.Vector3(point.x + n.x * halfWidth, point.y + n.y * halfWidth, piece.centreZ - halfHeight),
  ]);
  const parts = [shellFromCorners(rings, [0, 2])];
  for (const side of [-1, 1] as const) {
    const panel = rectangularDuctPanel(length, 2 * halfHeight, local.filter((opening) => opening.side === side).map((opening) => ({
      centre: { x: -side * opening.along, y: opening.centreZ - piece.centreZ },
      widthMm: opening.widthMm, heightMm: opening.heightMm, round: opening.round,
    })));
    const basis = new THREE.Matrix4().makeBasis(
      new THREE.Vector3(-side * d.x, -side * d.y, 0), new THREE.Vector3(0, 0, 1), new THREE.Vector3(side * n.x, side * n.y, 0),
    );
    basis.setPosition(mid.x + side * n.x * halfWidth, mid.y + side * n.y * halfWidth, piece.centreZ);
    panel.applyMatrix4(basis);
    const flat = panel.toNonIndexed();
    panel.dispose();
    flat.deleteAttribute('uv');
    parts.push(flat);
  }
  const merged = mergeGeometries(parts, false);
  parts.forEach((part) => part.dispose());
  return merged;
}

/**
 * A radius take-off's shell through its sections: flat top and bottom, the throat and heel shaded smooth so they read
 * as one sheet, then the neck. Its foot stays open: that is the hole in the main.
 */
/** Cheek normals within this angle of each other are averaged at their shared corner: a curve shades smooth, a crotch or a flange stays sharp. */
const SMOOTH_Y_CREASE_RAD = (25 * Math.PI) / 180;

/**
 * A smooth Y's one body (ductSmoothY): its outline `t` outside the clear shape, flat on top and bottom, its cheeks round
 * the run's neck, the throats, the outlets' necks, the heels and the crotch (and a capped half's plate), open at its
 * inlet and outlets. Faces wound to their normals, whichever way the plan is handed.
 */
export function smoothYShell(split: SplitFittingGeometry, t: number): THREE.BufferGeometry {
  const outline = smoothYOutline(split.smooth!, t, 24);
  const plan = outline.points.map((point) => smoothYToPlan(split.origin, split.direction, point));
  const count = plan.length;
  const top = split.bottomZ + split.parentSection.heightMm + t;
  const bottom = split.bottomZ - t;
  const positions: number[] = [];
  const normals: number[] = [];
  const push = (corner: THREE.Vector3, normal: THREE.Vector3) => {
    positions.push(corner.x, corner.y, corner.z);
    normals.push(normal.x, normal.y, normal.z);
  };
  const triangle = (corners: [THREE.Vector3, THREE.Vector3, THREE.Vector3], faces: [THREE.Vector3, THREE.Vector3, THREE.Vector3]) => {
    const facing = new THREE.Vector3().crossVectors(corners[1].clone().sub(corners[0]), corners[2].clone().sub(corners[0])).dot(faces[0]);
    const order = facing < 0 ? [0, 2, 1] : [0, 1, 2];
    for (const index of order) push(corners[index]!, faces[index]!);
  };
  // Outward across each edge: the outline's turning sense says which side is in.
  let twice = 0;
  plan.forEach((point, index) => {
    const next = plan[(index + 1) % count]!;
    twice += point.x * next.y - next.x * point.y;
  });
  const edgeNormal = (index: number) => {
    const a = plan[index]!;
    const b = plan[(index + 1) % count]!;
    const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const dx = (b.x - a.x) / length;
    const dy = (b.y - a.y) / length;
    return twice > 0 ? new THREE.Vector3(dy, -dx, 0) : new THREE.Vector3(-dy, dx, 0);
  };
  const open = new Set(outline.open);
  const at = (index: number, z: number) => new THREE.Vector3(plan[index]!.x, plan[index]!.y, z);
  const up = new THREE.Vector3(0, 0, 1);
  const down = new THREE.Vector3(0, 0, -1);
  const faces = THREE.ShapeUtils.triangulateShape(plan.map((point) => new THREE.Vector2(point.x, point.y)), []);
  for (const [z, face] of [[top, up], [bottom, down]] as const) {
    for (const [a, b, c] of faces) triangle([at(a!, z), at(b!, z), at(c!, z)], [face, face, face]);
  }
  for (let index = 0; index < count; index += 1) {
    if (open.has(index)) continue;
    const next = (index + 1) % count;
    const own = edgeNormal(index);
    const shared = (other: number) => {
      if (open.has(other)) return own;
      const theirs = edgeNormal(other);
      return own.angleTo(theirs) < SMOOTH_Y_CREASE_RAD ? own.clone().add(theirs).normalize() : own;
    };
    const from = shared((index - 1 + count) % count);
    const to = shared(next);
    triangle([at(index, bottom), at(next, bottom), at(next, top)], [from, to, to]);
    triangle([at(index, bottom), at(next, top), at(index, top)], [from, to, from]);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  return geometry;
}

/** A split leg's transition to its outlet (a divided-flow leg's, or a smooth Y's shallower outlet): flat on the bottom, its necks either end. */
function splitTransitionShell(split: SplitFittingGeometry, branch: SplitFittingGeometry['branches'][number], t: number): THREE.BufferGeometry | null {
  const { start, end, from, to, lengthMm } = branch.transition!;
  const direction = branch.outlet.direction;
  const normal = { x: -direction.y, y: direction.x };
  const neck = Math.min(split.neckMm, lengthMm / 2);
  const at = (distance: number) => ({ x: start.x + direction.x * distance, y: start.y + direction.y * distance });
  const ring = (point: Point2D, section: DuctLeg): DuctSweepRing => ({
    point, normal, halfWidth: section.widthMm / 2 + t, halfHeight: section.heightMm / 2 + t, centreZ: split.bottomZ + section.heightMm / 2,
  });
  return sweepRectangularRings([ring(start, from), ring(at(neck), from), ring(at(lengthMm - neck), to), ring(end, to)]);
}

export function radiusTakeoffShell(piece: DuctPiece, t: number): THREE.BufferGeometry {
  const takeoff = piece.takeoff!;
  const shape = radiusTakeoffShape(piece.widthMm, takeoff.radiusRatio);
  const u = piece.direction;
  const v = takeoff.parentDirection;
  const top = piece.centreZ + piece.heightMm / 2 + t;
  const bottom = piece.centreZ - piece.heightMm / 2 - t;
  const at = ({ a, b }: TakeoffPoint, z: number) => new THREE.Vector3(piece.start.x + u.x * a + v.x * b, piece.start.y + u.y * a + v.y * b, z);
  const facing = ({ a, b }: TakeoffPoint, sign = 1) => new THREE.Vector3(sign * (u.x * a + v.x * b), sign * (u.y * a + v.y * b), 0);
  const positions: number[] = [];
  const normals: number[] = [];
  /** Corners in order round the quad, each with its normal; wound to face them, whichever way the frame is handed. */
  const quad = (corners: THREE.Vector3[], faces: THREE.Vector3[]) => {
    const across = new THREE.Vector3().crossVectors(corners[2]!.clone().sub(corners[0]!), corners[3]!.clone().sub(corners[1]!));
    const order = across.dot(faces[0]!) < 0 ? [0, 2, 1, 0, 3, 2] : [0, 1, 2, 0, 2, 3];
    for (const index of order) {
      const { x, y, z } = corners[index]!;
      const normal = faces[index]!;
      positions.push(x, y, z);
      normals.push(normal.x, normal.y, normal.z);
    }
  };
  const flats: Array<[number, THREE.Vector3]> = [[top, new THREE.Vector3(0, 0, 1)], [bottom, new THREE.Vector3(0, 0, -1)]];
  const sections = radiusTakeoffSections(shape, t);
  sections.forEach((section, index) => {
    const before = sections[index - 1];
    if (!before) {
      // The throat's toe, on the main's wall: as high as the skin is thick.
      const face = facing({ a: 0, b: 1 }, -1);
      if (section.inner.a > section.outer.a) quad([at(section.outer, bottom), at(section.inner, bottom), at(section.inner, top), at(section.outer, top)], [face, face, face, face]);
      return;
    }
    for (const [z, face] of flats) quad([at(before.inner, z), at(before.outer, z), at(section.outer, z), at(section.inner, z)], [face, face, face, face]);
    const throatBefore = facing(before.across, -1);
    const throatNow = facing(section.across, -1);
    quad([at(before.inner, bottom), at(section.inner, bottom), at(section.inner, top), at(before.inner, top)], [throatBefore, throatNow, throatNow, throatBefore]);
    if (!before.onHeel) return;
    const heelBefore = facing(before.across);
    const heelNow = facing(section.across);
    quad([at(before.outer, bottom), at(section.outer, bottom), at(section.outer, top), at(before.outer, top)], [heelBefore, heelNow, heelNow, heelBefore]);
  });
  const half = piece.widthMm / 2 + t;
  const from = shape.throatMm;
  const to = Math.max(from, piece.lengthMm);
  const neck = (a: number, side: number, z: number) => at({ a, b: side * half }, z);
  for (const [z, face] of flats) quad([neck(from, -1, z), neck(from, 1, z), neck(to, 1, z), neck(to, -1, z)], [face, face, face, face]);
  for (const side of [-1, 1]) {
    const face = facing({ a: 0, b: 1 }, side);
    quad([neck(from, side, bottom), neck(to, side, bottom), neck(to, side, top), neck(from, side, top)], [face, face, face, face]);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  return geometry;
}

/**
 * Open rectangular tube swept along a plan polyline at a fixed centre height.
 * Corners are mitred, so a square elbow's heel and throat come out exact.
 */
export function sweepRectangularTube(points: Point2D[], centreZ: number, halfWidth: number, halfHeight: number): THREE.BufferGeometry | null {
  const path = dedupe(points);
  if (path.length < 2) return null;
  const rings: THREE.Vector3[][] = path.map((point, index) => {
    const before = index > 0 ? path[index - 1]! : null;
    const after = index < path.length - 1 ? path[index + 1]! : null;
    const dIn = before ? unit2({ x: point.x - before.x, y: point.y - before.y }) : null;
    const dOut = after ? unit2({ x: after.x - point.x, y: after.y - point.y }) : null;
    const nIn = dIn ? { x: -dIn.y, y: dIn.x } : null;
    const nOut = dOut ? { x: -dOut.y, y: dOut.x } : null;
    let normal = nIn && nOut ? unit2({ x: nIn.x + nOut.x, y: nIn.y + nOut.y }) : (nIn ?? nOut)!;
    // Mitre: keep the side walls parallel to each leg through the corner.
    const reference = nIn ?? nOut!;
    const cosine = Math.max(0.2, normal.x * reference.x + normal.y * reference.y);
    normal = { x: normal.x / cosine, y: normal.y / cosine };
    const side = (sign: number, up: number) => new THREE.Vector3(
      point.x + normal.x * halfWidth * sign, point.y + normal.y * halfWidth * sign, centreZ + up * halfHeight,
    );
    return [side(1, 1), side(-1, 1), side(-1, -1), side(1, -1)];
  });
  return shellFromCorners(rings);
}

function unit2(v: Point2D): Point2D {
  const length = Math.hypot(v.x, v.y) || 1;
  return { x: v.x / length, y: v.y / length };
}

/**
 * A duct's section frame along a 3D centreline: tangent t, width axis n
 * (always horizontal: square to the segment's plan direction, or `across` for
 * a path in a riser's vertical plane) and height axis u = t × n (up on a level
 * segment). The width stays horizontal through risers and their elbows.
 */
function segmentFrames(points: DuctPoint3[], across?: Point2D): Array<{ t: THREE.Vector3; n: THREE.Vector3; u: THREE.Vector3 }> {
  const frames: Array<{ t: THREE.Vector3; n: THREE.Vector3; u: THREE.Vector3 }> = [];
  for (let index = 1; index < points.length; index += 1) {
    const a = points[index - 1]!;
    const b = points[index]!;
    const t = new THREE.Vector3(b.x - a.x, b.y - a.y, b.z - a.z).normalize();
    const planLength = Math.hypot(t.x, t.y);
    const plan = across ? { x: across.y, y: -across.x } : planLength > 1e-6 ? { x: t.x / planLength, y: t.y / planLength } : { x: 1, y: 0 };
    const n = new THREE.Vector3(-plan.y, plan.x, 0);
    frames.push({ t, n, u: new THREE.Vector3().crossVectors(t, n).normalize() });
  }
  return frames;
}

function dedupe3(points: DuctPoint3[]): DuctPoint3[] {
  return points.filter((point, index) => index === 0
    || Math.hypot(point.x - points[index - 1]!.x, point.y - points[index - 1]!.y, point.z - points[index - 1]!.z) > 1e-3);
}

/**
 * Section outline points around a 3D centreline, mitred at interior points
 * (each incoming ring is carried along its segment onto the bisector plane).
 */
function sectionRings(
  path: DuctPoint3[],
  outline: (index: number) => Array<[number, number]>,
  across?: Point2D,
): THREE.Vector3[][] {
  const frames = segmentFrames(path, across);
  return path.map((point, index) => {
    const incoming = frames[index - 1];
    const outgoing = frames[index];
    const frame = incoming ?? outgoing!;
    const centre = new THREE.Vector3(point.x, point.y, point.z);
    const bisector = incoming && outgoing ? incoming.t.clone().add(outgoing.t).normalize() : null;
    return outline(index).map(([a, b]) => {
      const offset = frame.n.clone().multiplyScalar(a).add(frame.u.clone().multiplyScalar(b));
      if (bisector && bisector.lengthSq() > 1e-9) {
        const along = -offset.dot(bisector) / Math.max(0.2, frame.t.dot(bisector));
        offset.add(frame.t.clone().multiplyScalar(along));
      }
      return centre.clone().add(offset);
    });
  });
}

/**
 * Open rectangular tube along a 3D centreline (risers, vertical elbows and
 * offsets, riser transitions), half sizes per point or constant.
 */
export function sweepRectangularPath3(
  points: DuctPoint3[],
  halves: { halfWidth: number; halfHeight: number } | Array<{ halfWidth: number; halfHeight: number }>,
  across?: Point2D,
): THREE.BufferGeometry | null {
  const path = Array.isArray(halves) ? points : dedupe3(points);
  if (path.length < 2) return null;
  const halfAt = (index: number) => (Array.isArray(halves) ? halves[index]! : halves);
  const rings = sectionRings(path, (index) => {
    const { halfWidth, halfHeight } = halfAt(index);
    return [[halfWidth, halfHeight], [-halfWidth, halfHeight], [-halfWidth, -halfHeight], [halfWidth, -halfHeight]];
  }, across);
  return shellFromCorners(rings);
}

/** Open circular tube along a 3D centreline, radius per point or constant. */
export function sweepCircularPath3(points: DuctPoint3[], radii: number | number[], across?: Point2D): THREE.BufferGeometry | null {
  const path = Array.isArray(radii) ? points : dedupe3(points);
  if (path.length < 2) return null;
  const rings = sectionRings(path, (index) => {
    const radius = Array.isArray(radii) ? radii[index]! : radii;
    const outline: Array<[number, number]> = [];
    for (let k = 0; k < ROUND_SEGMENTS; k += 1) {
      const phi = (2 * Math.PI * k) / ROUND_SEGMENTS;
      outline.push([radius * Math.cos(phi), radius * Math.sin(phi)]);
    }
    return outline;
  }, across);
  return ringShell(rings);
}

function ringShell(rings: THREE.Vector3[][]): THREE.BufferGeometry {
  const positions: number[] = [];
  for (let index = 1; index < rings.length; index += 1) {
    const r0 = rings[index - 1]!;
    const r1 = rings[index]!;
    for (let k = 0; k < r0.length; k += 1) {
      const next = (k + 1) % r0.length;
      for (const vertex of [r0[k]!, r0[next]!, r1[next]!, r0[k]!, r1[next]!, r1[k]!]) positions.push(vertex.x, vertex.y, vertex.z);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.computeVertexNormals();
  return geometry;
}

/** Box in a frame (axis along the duct, n across it, z up). */
export interface DuctRoundRing {
  point: Point2D;
  /** Centre height of the ring. */
  z: number;
  radius: number;
}

const ROUND_SEGMENTS = 24;

/**
 * Open circular tube through explicit rings (lofts for round reducers and
 * cones). Rings are square to the plan direction at their point; interior
 * rings are mitred (an ellipse on the bisector plane), so a gored elbow drawn
 * through its seam points shows its gores.
 */
export function sweepCircularRings(rings: DuctRoundRing[]): THREE.BufferGeometry | null {
  if (rings.length < 2) return null;
  const directionAt = (index: number): Point2D => {
    const before = index > 0 ? rings[index]!.point : null;
    const after = index + 1 < rings.length ? rings[index + 1]!.point : null;
    const unitOf = (a: Point2D, b: Point2D) => {
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const length = Math.hypot(dx, dy) || 1;
      return { x: dx / length, y: dy / length };
    };
    const d1 = before ? unitOf(rings[index - 1]!.point, before) : null;
    const d2 = after ? unitOf(rings[index]!.point, after) : null;
    if (d1 && d2) {
      const sum = { x: d1.x + d2.x, y: d1.y + d2.y };
      const length = Math.hypot(sum.x, sum.y);
      return length < 1e-9 ? d1 : { x: sum.x / length, y: sum.y / length };
    }
    return (d1 ?? d2)!;
  };
  const segmentDirection = (index: number): Point2D => {
    const a = rings[Math.max(0, index - (index + 1 < rings.length ? 0 : 1))]!.point;
    const b = rings[Math.min(rings.length - 1, index + (index + 1 < rings.length ? 1 : 0))]!.point;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const length = Math.hypot(dx, dy) || 1;
    return { x: dx / length, y: dy / length };
  };
  const corners = rings.map((ring, index) => {
    const bisector = directionAt(index);
    const segment = segmentDirection(index);
    // Across the bisector plane the ring stretches by 1 / cos(half turn).
    const stretch = 1 / Math.max(0.2, Math.abs(bisector.x * segment.x + bisector.y * segment.y));
    const across = { x: -bisector.y, y: bisector.x };
    const points: THREE.Vector3[] = [];
    for (let k = 0; k < ROUND_SEGMENTS; k += 1) {
      const phi = (2 * Math.PI * k) / ROUND_SEGMENTS;
      const a = ring.radius * Math.cos(phi) * stretch;
      points.push(new THREE.Vector3(ring.point.x + across.x * a, ring.point.y + across.y * a, ring.z + ring.radius * Math.sin(phi)));
    }
    return points;
  });
  return loftRings(corners);
}

/** Open tube through rings of matching vertices (a quad between each pair of neighbouring rings). */
export function loftRings(rings: ReadonlyArray<readonly THREE.Vector3[]>): THREE.BufferGeometry | null {
  if (rings.length < 2) return null;
  const positions: number[] = [];
  for (let index = 1; index < rings.length; index += 1) {
    const r0 = rings[index - 1]!;
    const r1 = rings[index]!;
    for (let k = 0; k < r0.length; k += 1) {
      const next = (k + 1) % r0.length;
      const quad = [r0[k]!, r0[next]!, r1[next]!, r0[k]!, r1[next]!, r1[k]!];
      for (const vertex of quad) positions.push(vertex.x, vertex.y, vertex.z);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.computeVertexNormals();
  return geometry;
}

/**
 * A round collar off a round main (a 90° tap, a conical tap, a 45° lateral),
 * as the fabricator cuts it: every generator of the collar runs back to where
 * it meets the main's cylinder, so the collar ends on the saddle along the
 * curved wall instead of in a flat ring that stands off the main on one side.
 * `t` grows the collar and the main alike (the sheet, or sheet and insulation
 * for the skin). A conical tap on a round main is concentric with its branch.
 * Its start ring (on the main) and end ring (the branch end), or null for a
 * collar off a flat wall.
 */
export function roundMainCollarRings(piece: DuctPiece, t: number): { start: THREE.Vector3[]; end: THREE.Vector3[] } | null {
  const takeoff = piece.takeoff;
  const main = takeoff?.roundMain;
  if (!takeoff || !main || piece.diameterMm === undefined) return null;
  const mainRadius = main.diameterMm / 2 + main.sheetMm + t - (piece.sheetThicknessMm ?? 1);
  const radius = piece.diameterMm / 2 + t;
  const mouth = takeoff.style === 'round-conical' && takeoff.openingMm ? takeoff.openingMm / 2 + t : radius;
  const z = piece.centreZ;
  const across = { x: -piece.direction.y, y: piece.direction.x };
  const ring = (point: Point2D, r: number) => Array.from({ length: ROUND_SEGMENTS }, (_, k) => {
    const phi = (2 * Math.PI * k) / ROUND_SEGMENTS;
    const a = r * Math.cos(phi);
    return new THREE.Vector3(point.x + across.x * a, point.y + across.y * a, z + r * Math.sin(phi));
  });
  const end = ring(piece.end, radius);
  const m = takeoff.parentDirection;
  // Across the main's (level) axis: drop the component along it.
  const acrossAxis = (x: number, y: number, h: number) => {
    const along = x * m.x + y * m.y;
    return { x: x - m.x * along, y: y - m.y * along, z: h };
  };
  const start = ring(piece.start, mouth).map((from, k) => {
    const generator = end[k]!.clone().sub(from);
    const w = acrossAxis(from.x - main.axisPoint.x, from.y - main.axisPoint.y, from.z - main.axisZ);
    const u = acrossAxis(generator.x, generator.y, generator.z);
    const a = u.x * u.x + u.y * u.y + u.z * u.z;
    if (a < 1e-9) return from;
    const b = 2 * (w.x * u.x + w.y * u.y + w.z * u.z);
    const c = w.x * w.x + w.y * w.y + w.z * w.z - mainRadius * mainRadius;
    const discriminant = b * b - 4 * a * c;
    // It leaves the cylinder at the larger root; a generator that misses it keeps its closest approach.
    const s = discriminant >= 0 ? (-b + Math.sqrt(discriminant)) / (2 * a) : -b / (2 * a);
    return from.clone().add(generator.multiplyScalar(s));
  });
  return { start, end };
}

/** A round-main collar cut to its saddle, with its spin-in bead just past the saddle's far point. */
function addRoundMainCollar(piece: DuctPiece, t: number, metal: THREE.Material, push: MeshPush): boolean {
  const rings = roundMainCollarRings(piece, t);
  if (!rings) return false;
  push('duct-metal', metal, loftRings([rings.start, rings.end]));
  if (piece.takeoff?.style === 'round-conical') return true;
  const d = piece.direction;
  const reach = Math.max(...rings.start.map((point) => (point.x - piece.start.x) * d.x + (point.y - piece.start.y) * d.y));
  const from = Math.max(0, Math.min(reach + 25, piece.lengthMm - 8));
  const at = (distance: number) => ({ x: piece.start.x + d.x * distance, y: piece.start.y + d.y * distance });
  const radius = piece.diameterMm! / 2 + t + 4;
  push('duct-flanges', material(DUCT_3D_COLORS.flange, 0.15, 0.5),
    sweepCircularRings([{ point: at(from), z: piece.centreZ, radius }, { point: at(from + 8), z: piece.centreZ, radius }]));
  return true;
}

/** A flat disc square to `axis` (end cap, damper blade). */
function roundDisc(centre: THREE.Vector3, axis: Point2D, radius: number): THREE.BufferGeometry {
  const disc = new THREE.CircleGeometry(radius, ROUND_SEGMENTS);
  // CircleGeometry lies in XY facing +Z: turn +Z onto the plan axis.
  disc.applyMatrix4(new THREE.Matrix4().makeRotationFromQuaternion(
    new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), new THREE.Vector3(axis.x, axis.y, 0).normalize()),
  ));
  disc.applyMatrix4(new THREE.Matrix4().makeTranslation(centre.x, centre.y, centre.z));
  return disc;
}

function orientedBox(centre: THREE.Vector3, axis: Point2D, sizeAxis: number, sizeAcross: number, sizeUp: number): THREE.BufferGeometry {
  const geometry = new THREE.BoxGeometry(sizeAxis, sizeAcross, sizeUp);
  const n = { x: -axis.y, y: axis.x };
  const basis = new THREE.Matrix4().makeBasis(
    new THREE.Vector3(axis.x, axis.y, 0),
    new THREE.Vector3(n.x, n.y, 0),
    new THREE.Vector3(0, 0, 1),
  );
  basis.setPosition(centre);
  geometry.applyMatrix4(basis);
  return geometry;
}

/** Insulated: a load-bearing insert at least this long along the duct (mm, practice). */
const INSERT_ALONG_MM = 100;
/** Aluminium cladding over the rubber outdoors (mm). */
const CLADDING_MM = 1;
/** A flange's rubber box: twice the flange's projection along the duct, and this much more (mm; the takeoff's band). */
const FLANGE_BOX_MARGIN_MM = 100;
/** Cladding sheets along the duct, lapped (mm, practice); a lap drawn no nearer a straight's end than this. */
const CLADDING_SHEET_MM = 500;
const LAP_END_CLEAR_MM = 50;

/** The part of a straight between two stations along its run (a vertical one too). */
function straightPart(piece: DuctPiece, fromMm: number, toMm: number): DuctPiece {
  const span = piece.stationEndMm - piece.stationStartMm || 1;
  const a = Math.max(0, Math.min(1, (fromMm - piece.stationStartMm) / span));
  const b = Math.max(0, Math.min(1, (toMm - piece.stationStartMm) / span));
  const point = (f: number) => ({ x: piece.start.x + (piece.end.x - piece.start.x) * f, y: piece.start.y + (piece.end.y - piece.start.y) * f });
  const z = (f: number) => piece.centreZ + (piece.endCentreZ - piece.centreZ) * f;
  return {
    ...piece, start: point(a), end: point(b), centreZ: z(a), endCentreZ: z(b),
    stationStartMm: piece.stationStartMm + span * a, stationEndMm: piece.stationStartMm + span * b, lengthMm: piece.lengthMm * (b - a),
    bottomZ: piece.bottomZ + Math.min(z(a), z(b)) - Math.min(piece.centreZ, piece.endCentreZ),
  };
}

/**
 * The laps of the cladding: a band a little proud of it at every sheet's edge, every CLADDING_SHEET_MM along the run (the
 * sheets run on across the pieces), drawn on its straights clear of their ends.
 */
function addCladdingLaps(piece: DuctPiece, t: number, lap: THREE.Material, push: MeshPush): void {
  if (piece.kind !== 'straight' || piece.frame) return;
  const lapPush: MeshPush = (name, _mat, geometry) => {
    if (name === 'duct-metal') push('duct-cladding-laps', lap, geometry);
    else geometry?.dispose();
  };
  const first = Math.ceil((piece.stationStartMm + LAP_END_CLEAR_MM) / CLADDING_SHEET_MM) * CLADDING_SHEET_MM;
  for (let station = first; station < piece.stationEndMm - LAP_END_CLEAR_MM; station += CLADDING_SHEET_MM) {
    addPieceMeshes(straightPart(piece, station - 6, station + 6), t + 1.5, lap, lapPush);
  }
}

/** Flange frame at a joint: four bars around the outside of the section. */
function flangeFrame(joint: DuctJoint, heightMm: number, thicknessMm: number): THREE.BufferGeometry[] {
  const centre = new THREE.Vector3(joint.point.x, joint.point.y, joint.centreZ);
  const n = { x: -joint.direction.y, y: joint.direction.x };
  const w = joint.outerWidthMm;
  const h = joint.outerHeightMm;
  const offset = (across: number, up: number) => centre.clone().add(new THREE.Vector3(n.x * across, n.y * across, up));
  return [
    orientedBox(offset(0, h / 2 + heightMm / 2), joint.direction, thicknessMm, w + 2 * heightMm, heightMm),
    orientedBox(offset(0, -h / 2 - heightMm / 2), joint.direction, thicknessMm, w + 2 * heightMm, heightMm),
    orientedBox(offset(w / 2 + heightMm / 2, 0), joint.direction, thicknessMm, heightMm, h),
    orientedBox(offset(-w / 2 - heightMm / 2, 0), joint.direction, thicknessMm, heightMm, h),
  ];
}

function flangeHeight(joint: DuctJoint): { height: number; thickness: number; angle: boolean } | null {
  const hardware = joint.hardware;
  if (!hardware || joint.kind === 'unit-connection') return null;
  if (hardware.system === 'angle-flange' && hardware.angleMember) {
    return { height: hardware.angleMember.legMm, thickness: 2 * hardware.angleMember.thicknessMm + 3, angle: true };
  }
  if (hardware.system === 'ductmate') return { height: hardware.label.includes('45') ? 45 : hardware.label.includes('35') ? 35 : 25, thickness: 6, angle: false };
  return { height: 30, thickness: 6, angle: false };
}

export interface DuctMeshContext {
  allElements: HvacElement[];
  ductSettings?: DuctDesignSettings;
}

const DEFAULT_SETTINGS = resolveDuctSettings({});

type MeshPush = (name: string, mat: THREE.Material, geometry: THREE.BufferGeometry | null) => void;

/** A gored elbow's centreline in its own coordinates: straight gores between seams, half gores at the ends. */
function goredCentreline(elbow: DuctElbow): Point2D[] {
  const pieces = Math.max(2, elbow.gores ?? 5);
  const theta = (elbow.angleDeg * Math.PI) / 180;
  const step = theta / (pieces - 1);
  const centre = elbow.arcCentre!;
  const startAngle = Math.atan2(elbow.bendStart.y - centre.y, elbow.bendStart.x - centre.x);
  const onArc = (angle: number) => ({
    x: centre.x + Math.cos(startAngle + elbow.turnSign * angle) * elbow.centrelineRadiusMm,
    y: centre.y + Math.sin(startAngle + elbow.turnSign * angle) * elbow.centrelineRadiusMm,
  });
  const points = [elbow.startPoint, elbow.bendStart];
  for (let k = 0; k < pieces - 1; k += 1) points.push(onArc(step / 2 + k * step));
  points.push(elbow.bendEnd, elbow.endPoint);
  return points;
}

/**
 * The 3D centreline of a piece that is not level: a riser piece (straight up
 * or down its plan point) or a fitting in a riser's vertical plane. Null for
 * level pieces, which sweep along their plan path.
 */
export function piecePath3(piece: DuctPiece): DuctPoint3[] | null {
  if (piece.frame) {
    const frame = piece.frame;
    let local: Point2D[] | null = null;
    if (piece.kind === 'elbow' && piece.elbow) {
      const elbow = piece.elbow;
      local = elbow.style === 'square-vaned' ? [elbow.startPoint, elbow.corner, elbow.endPoint]
        : elbow.style === 'gored' ? goredCentreline(elbow)
          : [elbow.startPoint, ...sampleArc(elbow, elbow.centrelineRadiusMm, 12), elbow.endPoint];
    } else if (piece.kind === 'offset' && piece.offset) {
      local = piece.offset.centreline;
    }
    return local ? local.map((point) => frameToWorld(frame, point)) : null;
  }
  if (piece.vertical) return [{ ...piece.start, z: piece.centreZ }, { ...piece.end, z: piece.endCentreZ }];
  return null;
}

/** A transition between a rectangular and a round end (either way). */
function isSquareToRound(piece: DuctPiece): boolean {
  return piece.kind === 'transition' && (piece.diameterMm === undefined) !== (piece.endDiameterMm === undefined);
}

/**
 * Square-to-round loft (the development's triangles) placed by a frame: world =
 * origin + axis·s + across·a + up·u.
 */
function squareToRoundGeometry(origin: THREE.Vector3, axis: THREE.Vector3, across: THREE.Vector3, up: THREE.Vector3, input: SquareToRoundInput): THREE.BufferGeometry {
  const positions: number[] = [];
  for (const triangle of squareToRoundTriangles({ ...input, segmentsPerQuarter: 6 })) {
    for (const point of triangle) {
      const world = origin.clone().addScaledVector(axis, point.s).addScaledVector(across, point.a).addScaledVector(up, point.u);
      positions.push(world.x, world.y, world.z);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.computeVertexNormals();
  return geometry;
}

/**
 * A level square-to-round (SMACNA Fig. 2-7), flat bottom shared: a straight
 * neck of each shape and the development between them.
 */
function addSquareToRoundLevel(piece: DuctPiece, t: number, metal: THREE.Material, push: MeshPush): void {
  const rectFirst = piece.diameterMm === undefined;
  const d = piece.direction;
  const n = { x: -d.y, y: d.x };
  const neck = Math.min(piece.transition?.neckMm ?? 0, piece.lengthMm / 2);
  const at = (distance: number) => ({ x: piece.start.x + d.x * distance, y: piece.start.y + d.y * distance });
  const rect = rectFirst ? { w: piece.widthMm, h: piece.heightMm } : { w: piece.endWidthMm, h: piece.endHeightMm };
  const diameter = rectFirst ? piece.endDiameterMm! : piece.diameterMm!;
  const rectCentre = piece.bottomZ + rect.h / 2;
  const circleCentre = piece.bottomZ + diameter / 2;
  const rectRing = (point: Point2D): DuctSweepRing => ({ point, normal: n, halfWidth: rect.w / 2 + t, halfHeight: rect.h / 2 + t, centreZ: rectCentre });
  const roundRing = (point: Point2D) => ({ point, z: circleCentre, radius: diameter / 2 + t });
  if (rectFirst) {
    push('duct-metal', metal, sweepRectangularRings([rectRing(piece.start), rectRing(at(neck))]));
    push('duct-metal', metal, sweepCircularRings([roundRing(at(piece.lengthMm - neck)), roundRing(piece.end)]));
  } else {
    push('duct-metal', metal, sweepCircularRings([roundRing(piece.start), roundRing(at(neck))]));
    push('duct-metal', metal, sweepRectangularRings([rectRing(at(piece.lengthMm - neck)), rectRing(piece.end)]));
  }
  const origin = new THREE.Vector3(at(neck).x, at(neck).y, 0);
  push('duct-metal', metal, squareToRoundGeometry(origin, new THREE.Vector3(d.x, d.y, 0), new THREE.Vector3(n.x, n.y, 0), new THREE.Vector3(0, 0, 1), {
    rectHalfWidthMm: rect.w / 2 + t, rectHalfHeightMm: rect.h / 2 + t, rectCentreUpMm: rectCentre,
    radiusMm: diameter / 2 + t, circleCentreUpMm: circleCentre,
    lengthMm: Math.max(1, piece.lengthMm - 2 * neck), rectAtStart: rectFirst,
  }));
}

/** Riser pieces and vertical-plane fittings: 3D sweeps with the width held horizontal. */
function addVerticalPiece(piece: DuctPiece, path: DuctPoint3[], t: number, metal: THREE.Material, push: MeshPush): void {
  const heading = piece.frame?.heading ?? piece.direction;
  const across = { x: -heading.y, y: heading.x };
  const round = piece.diameterMm !== undefined;
  const halfWidth = piece.widthMm / 2 + t;
  const halfHeight = piece.heightMm / 2 + t;
  const first = path[0]!;
  const last = path[path.length - 1]!;
  const along = (fraction: number): DuctPoint3 => ({
    x: first.x + (last.x - first.x) * fraction, y: first.y + (last.y - first.y) * fraction, z: first.z + (last.z - first.z) * fraction,
  });
  const cap = material(DUCT_3D_COLORS.cap, 0.12, 0.55);
  if (piece.kind === 'end-cap') {
    const centre = new THREE.Vector3(piece.end.x, piece.end.y, piece.endCentreZ);
    push('duct-caps', cap, round ? flatDisc(centre, halfWidth) : orientedBox(centre, heading, 2 * halfHeight, 2 * halfWidth, 2));
    return;
  }
  if (piece.kind === 'transition') {
    // Concentric on a riser: necks at each end, the slope between.
    const neck = Math.min(piece.transition?.neckMm ?? 0, piece.lengthMm / 2);
    const k = piece.lengthMm > 0 ? neck / piece.lengthMm : 0;
    const points = [first, along(k), along(1 - k), last];
    if (isSquareToRound(piece)) {
      // Square-to-round on a riser, concentric: rectangular and round necks, the development between.
      const rectFirst = piece.diameterMm === undefined;
      const rect = rectFirst ? { w: piece.widthMm, h: piece.heightMm } : { w: piece.endWidthMm, h: piece.endHeightMm };
      const radius = (rectFirst ? piece.endDiameterMm! : piece.diameterMm!) / 2 + t;
      const rectHalves = { halfWidth: rect.w / 2 + t, halfHeight: rect.h / 2 + t };
      const [a, b, c, e] = points as [DuctPoint3, DuctPoint3, DuctPoint3, DuctPoint3];
      push('duct-metal', metal, rectFirst ? sweepRectangularPath3([a, b], [rectHalves, rectHalves], across) : sweepCircularPath3([a, b], [radius, radius], across));
      push('duct-metal', metal, rectFirst ? sweepCircularPath3([c, e], [radius, radius], across) : sweepRectangularPath3([c, e], [rectHalves, rectHalves], across));
      const axis = new THREE.Vector3(c.x - b.x, c.y - b.y, c.z - b.z);
      const length = axis.length();
      if (length > 1e-6) {
        axis.divideScalar(length);
        const n = new THREE.Vector3(-heading.y, heading.x, 0);
        const up = new THREE.Vector3().crossVectors(axis, n).normalize();
        push('duct-metal', metal, squareToRoundGeometry(new THREE.Vector3(b.x, b.y, b.z), axis, n, up, {
          rectHalfWidthMm: rectHalves.halfWidth, rectHalfHeightMm: rectHalves.halfHeight, rectCentreUpMm: 0,
          radiusMm: radius, circleCentreUpMm: 0, lengthMm: length, rectAtStart: rectFirst,
        }));
      }
      return;
    }
    if (round) {
      const r1 = piece.diameterMm! / 2 + t;
      const r2 = (piece.endDiameterMm ?? piece.diameterMm!) / 2 + t;
      push('duct-metal', metal, sweepCircularPath3(points, [r1, r1, r2, r2], across));
    } else {
      const a = { halfWidth, halfHeight };
      const b = { halfWidth: piece.endWidthMm / 2 + t, halfHeight: piece.endHeightMm / 2 + t };
      push('duct-metal', metal, sweepRectangularPath3(points, [a, a, b, b], across));
    }
    return;
  }
  const sweep = (points: DuctPoint3[], grow = 0) => (round
    ? sweepCircularPath3(points, piece.diameterMm! / 2 + t + grow, across)
    : sweepRectangularPath3(points, { halfWidth: halfWidth + grow, halfHeight: halfHeight + grow }, across));
  if (piece.kind === 'connector' && piece.lengthMm > 0) {
    const edge = Math.min(0.45, (piece.connectorMetalMm ?? piece.lengthMm * 0.3) / piece.lengthMm);
    push('duct-metal', metal, sweep([first, along(edge)]));
    push('duct-metal', metal, sweep([along(1 - edge), last]));
    push('duct-fabric', material(DUCT_3D_COLORS.fabric, 0.05, 0.95), sweep([along(edge), along(1 - edge)], 6));
    return;
  }
  push('duct-metal', metal, sweep(path));
  if (piece.kind === 'damper') {
    // One blade across the riser, part open, and the quadrant beside it.
    const mid = along(0.5);
    const centre = new THREE.Vector3(mid.x, mid.y, mid.z);
    const accent = material(DUCT_3D_COLORS.damper, 0.2, 0.5);
    const blade = round ? flatDisc(centre, halfWidth - 3) : orientedBox(centre, heading, 2 * halfHeight - 6, 2 * halfWidth - 6, 2);
    blade.applyMatrix4(new THREE.Matrix4().makeTranslation(-centre.x, -centre.y, -centre.z));
    blade.applyMatrix4(new THREE.Matrix4().makeRotationAxis(new THREE.Vector3(across.x, across.y, 0), Math.PI / 6));
    blade.applyMatrix4(new THREE.Matrix4().makeTranslation(centre.x, centre.y, centre.z));
    push('duct-accessories', accent, blade);
    push('duct-accessories', accent, orientedBox(
      centre.clone().add(new THREE.Vector3(across.x * (halfWidth + 25), across.y * (halfWidth + 25), 0)), heading, 40, 50, 30));
  }
}

/** A horizontal disc (a round cap or damper blade on a riser). */
function flatDisc(centre: THREE.Vector3, radius: number): THREE.BufferGeometry {
  const disc = new THREE.CircleGeometry(radius, ROUND_SEGMENTS);
  disc.applyMatrix4(new THREE.Matrix4().makeTranslation(centre.x, centre.y, centre.z));
  return disc;
}

/** Flange frame on a riser: four flat bars round the section (W across the heading, H along it). */
function flatFlangeFrame(joint: DuctJoint, heightMm: number, thicknessMm: number): THREE.BufferGeometry[] {
  const centre = new THREE.Vector3(joint.point.x, joint.point.y, joint.centreZ);
  const h = joint.direction;
  const n = { x: -h.y, y: h.x };
  const w = joint.outerWidthMm;
  const d = joint.outerHeightMm;
  const at = (along: number, across: number) => centre.clone().add(new THREE.Vector3(h.x * along + n.x * across, h.y * along + n.y * across, 0));
  return [
    orientedBox(at(d / 2 + heightMm / 2, 0), n, w + 2 * heightMm, heightMm, thicknessMm),
    orientedBox(at(-d / 2 - heightMm / 2, 0), n, w + 2 * heightMm, heightMm, thicknessMm),
    orientedBox(at(0, w / 2 + heightMm / 2), h, d, heightMm, thicknessMm),
    orientedBox(at(0, -w / 2 - heightMm / 2), h, d, heightMm, thicknessMm),
  ];
}

/** Round pieces: circular sweeps, lofts and discs (SMACNA chapter 3 fittings). */
function addRoundPiece(piece: DuctPiece, t: number, metal: THREE.Material, push: MeshPush): void {
  const radius = piece.diameterMm! / 2 + t;
  const endRadius = (piece.endDiameterMm ?? piece.diameterMm!) / 2 + t;
  const z = piece.centreZ;
  if (piece.kind === 'end-cap') {
    push('duct-caps', material(DUCT_3D_COLORS.cap, 0.12, 0.55), roundDisc(new THREE.Vector3(piece.end.x, piece.end.y, z), piece.direction, radius));
    return;
  }
  if (piece.kind === 'elbow' && piece.elbow) {
    // Gored: straight pieces between the seams (half gores at the ends), mitred at each seam.
    push('duct-metal', metal, sweepCircularRings(goredCentreline(piece.elbow).map((point) => ({ point, z, radius }))));
    return;
  }
  if (piece.kind === 'offset' && piece.offset) {
    push('duct-metal', metal, sweepCircularRings(piece.offset.centreline.map((point) => ({ point, z, radius }))));
    return;
  }
  if (piece.kind === 'transition') {
    const neck = Math.min(piece.transition?.neckMm ?? 0, piece.lengthMm / 2);
    const at = (distance: number) => ({ x: piece.start.x + piece.direction.x * distance, y: piece.start.y + piece.direction.y * distance });
    // Flat bottom: each ring's centre sits half its own diameter above the shared bottom.
    const ring = (point: Point2D, r: number) => ({ point, z: piece.bottomZ - t + r, radius: r });
    push('duct-metal', metal, sweepCircularRings([
      ring(piece.start, radius), ring(at(neck), radius), ring(at(piece.lengthMm - neck), endRadius), ring(piece.end, endRadius),
    ]));
    return;
  }
  if (piece.kind === 'takeoff' && addRoundMainCollar(piece, t, metal, push)) return;
  if (piece.kind === 'takeoff' && (piece.takeoff?.style === 'conical' || piece.takeoff?.style === 'round-conical') && piece.takeoff.openingMm) {
    const mouth = piece.takeoff.openingMm / 2 + t;
    push('duct-metal', metal, sweepCircularRings([
      { point: piece.start, z: piece.bottomZ - t + mouth, radius: mouth }, { point: piece.end, z, radius },
    ]));
    return;
  }
  push('duct-metal', metal, sweepCircularRings([{ point: piece.start, z, radius }, { point: piece.end, z, radius }]));
  if (piece.kind === 'takeoff') {
    // Spin-in bead just outside the parent wall.
    const bead = { x: piece.start.x + piece.direction.x * 25, y: piece.start.y + piece.direction.y * 25 };
    const beadEnd = { x: bead.x + piece.direction.x * 8, y: bead.y + piece.direction.y * 8 };
    push('duct-flanges', material(DUCT_3D_COLORS.flange, 0.15, 0.5), sweepCircularRings([{ point: bead, z, radius: radius + 4 }, { point: beadEnd, z, radius: radius + 4 }]));
  }
  if (piece.kind === 'damper') {
    const mid = new THREE.Vector3((piece.start.x + piece.end.x) / 2, (piece.start.y + piece.end.y) / 2, z);
    const blade = roundDisc(mid, piece.direction, radius - 3);
    const axis = new THREE.Vector3(-piece.direction.y, piece.direction.x, 0);
    blade.applyMatrix4(new THREE.Matrix4().makeTranslation(-mid.x, -mid.y, -mid.z));
    blade.applyMatrix4(new THREE.Matrix4().makeRotationAxis(axis, Math.PI / 6));
    blade.applyMatrix4(new THREE.Matrix4().makeTranslation(mid.x, mid.y, mid.z));
    const accent = material(DUCT_3D_COLORS.damper, 0.2, 0.5);
    push('duct-accessories', accent, blade);
    const n = { x: -piece.direction.y, y: piece.direction.x };
    push('duct-accessories', accent, orientedBox(mid.clone().add(new THREE.Vector3(n.x * (radius + 25), n.y * (radius + 25), 0)), piece.direction, 40, 50, 30));
  }
}

/** A vertical rod (a slim cylinder) from `bottomZ` up `lengthMm`. */
function rodGeometry(point: Point2D, bottomZ: number, lengthMm: number, diameterMm: number): THREE.BufferGeometry {
  const rod = new THREE.CylinderGeometry(diameterMm / 2, diameterMm / 2, Math.max(1, lengthMm), 8);
  // CylinderGeometry runs along +Y: stand it on +Z.
  rod.applyMatrix4(new THREE.Matrix4().makeRotationX(Math.PI / 2));
  rod.applyMatrix4(new THREE.Matrix4().makeTranslation(point.x, point.y, bottomZ + lengthMm / 2));
  return rod;
}

/** Hangers (rods, trapeze angles, round bands) and riser angles. */
export function addDuctSupportMeshes(supports: DuctSupportPlan, push: MeshPush, insulationMm = 0): void {
  const steel = material(DUCT_3D_COLORS.support, 0.2, 0.6);
  const insert = material(DUCT_3D_COLORS.insert, 0.05, 0.8);
  const rodMaterial = material(DUCT_3D_COLORS.rod, 0.25, 0.5);
  for (const hanger of supports.hangers) {
    const d = hanger.direction;
    const n = { x: -d.y, y: d.x };
    for (const rod of hanger.rods) {
      if (rod.lengthMm <= 0) continue;
      push('duct-supports', rodMaterial, rodGeometry(rod.point, rod.bottomZ, rod.lengthMm,
        hanger.rod?.diameterMm ?? (hanger.kind === 'strap' ? FLEX_HANGER_WIRE_DIAMETER_MM : 10)));
    }
    if (hanger.bar) {
      // An equal angle under the duct: the flat leg bears on the duct, the upstand stiffens it.
      const { legMm, thicknessMm } = hanger.bar.member;
      const flat = new THREE.Vector3(hanger.point.x, hanger.point.y, hanger.supportZ - thicknessMm / 2);
      push('duct-supports', steel, orientedBox(flat, n, hanger.bar.lengthMm, legMm, thicknessMm));
      const upstand = new THREE.Vector3(hanger.point.x + d.x * (legMm / 2 - thicknessMm / 2), hanger.point.y + d.y * (legMm / 2 - thicknessMm / 2), hanger.supportZ - legMm / 2);
      push('duct-supports', steel, orientedBox(upstand, n, hanger.bar.lengthMm, thicknessMm, legMm));
      // On an insulated duct the rubber is not crushed: a load-bearing insert as thick as it between the bar and the
      // duct, a millimetre proud of the rubber so it shows.
      if (hanger.insert && insulationMm > 0) {
        const block = new THREE.Vector3(hanger.point.x, hanger.point.y, hanger.supportZ + insulationMm / 2);
        push('duct-supports-inserts', insert, orientedBox(block, n, hanger.outerWidthMm + 2, Math.max(INSERT_ALONG_MM, legMm + 20), insulationMm + 2));
      }
    } else if (hanger.kind === 'band' || hanger.kind === 'strap') {
      const radius = hanger.outerWidthMm / 2 + DUCT_BAND_RADIAL_OFFSET_MM;
      const centreZ = hanger.supportZ + hanger.outerHeightMm / 2;
      const halfBand = (hanger.kind === 'strap' ? FLEX_RULES.minStrapWidthMm : 25) / 2;
      if (hanger.kind === 'strap' && hanger.strapFrame) {
        const { centre, axis } = hanger.strapFrame;
        push('duct-supports', steel, sweepCircularPath3([-halfBand, halfBand].map((distance) => ({
          x: centre.x + axis.x * distance, y: centre.y + axis.y * distance, z: centre.z + axis.z * distance,
        })), radius));
        continue;
      }
      push('duct-supports', steel, sweepCircularRings([
        { point: { x: hanger.point.x - d.x * halfBand, y: hanger.point.y - d.y * halfBand }, z: centreZ, radius },
        { point: { x: hanger.point.x + d.x * halfBand, y: hanger.point.y + d.y * halfBand }, z: centreZ, radius },
      ]));
    }
  }
  for (const riser of supports.risers) {
    const h = riser.heading;
    const n = { x: -h.y, y: h.x };
    const leg = riser.member === 'L40×4' ? 40 : 50;
    for (const side of [1, -1]) {
      const centre = new THREE.Vector3(riser.point.x + h.x * side * (riser.outerHeightMm / 2 + leg / 2), riser.point.y + h.y * side * (riser.outerHeightMm / 2 + leg / 2), riser.z);
      push('duct-supports', steel, orientedBox(centre, n, riser.lengthMm, leg, leg));
    }
  }
}

/**
 * A flexible runout as installed: a corrugated tube (its jacket on an insulated
 * form) along its curve, sagging between the supports.
 */
function addFlexMeshes(piece: DuctPiece, push: MeshPush): void {
  const flex = piece.flex!;
  const radius = piece.widthMm / 2 + flex.jacketMm;
  const supports = flexSupportStations(piece.lengthMm);
  const sagged = saggedFlexPoints({ points: flex.points, stations: flex.stations, lengthMm: piece.lengthMm }, supports);
  // Resample about every 25 mm so the corrugations read.
  const samples = Math.max(8, Math.round(piece.lengthMm / 25));
  const points = Array.from({ length: samples + 1 }, (_, index) => flexPointAt({ points: sagged, stations: flex.stations }, (piece.lengthMm * index) / samples));
  const radii = points.map((_, index) => radius + (index % 2 === 0 ? 1.5 : -1.5));
  const heading = { x: points[points.length - 1]!.x - points[0]!.x, y: points[points.length - 1]!.y - points[0]!.y };
  const across = Math.hypot(heading.x, heading.y) > 1 ? undefined : { x: 1, y: 0 };
  push('duct-flex', material(flex.type === 'm-un' ? DUCT_3D_COLORS.galvanised : DUCT_3D_COLORS.flexJacket, flex.type === 'm-un' ? 0.3 : 0.15, 0.55),
    sweepCircularPath3(points, radii, across));
}

/**
 * A fire damper in its sleeve: the sleeve and the damper's casing band at the wall's centre plane. (Its access door is
 * a piece of its own, placed beside it where there is a straight: fireDamperDoorPlacement.ts.)
 */
function addFireDamperMeshes(piece: DuctPiece, t: number, metal: THREE.Material, push: MeshPush): void {
  const d = piece.direction;
  const along = (distance: number) => ({ x: piece.start.x + d.x * distance, y: piece.start.y + d.y * distance });
  const mid = piece.lengthMm / 2;
  const accent = material(DUCT_3D_COLORS.fireDamper, 0.2, 0.55);
  const z = piece.centreZ;
  if (piece.diameterMm !== undefined) {
    const radius = piece.diameterMm / 2 + t;
    push('duct-metal', metal, sweepCircularRings([{ point: piece.start, z, radius: radius + 3 }, { point: piece.end, z, radius: radius + 3 }]));
    push('duct-accessories', accent, sweepCircularRings([{ point: along(mid - 30), z, radius: radius + 25 }, { point: along(mid + 30), z, radius: radius + 25 }]));
  } else {
    const halfWidth = piece.widthMm / 2 + t;
    const halfHeight = piece.heightMm / 2 + t;
    push('duct-metal', metal, sweepRectangularTube([piece.start, piece.end], z, halfWidth + 3, halfHeight + 3));
    push('duct-accessories', accent, sweepRectangularTube([along(mid - 30), along(mid + 30)], z, halfWidth + 25, halfHeight + 25));
  }
}

/**
 * An access door's section (a plain straight) with the door proud of its side
 * or under its bottom (`duct-door`: the insulation pass stands it on the
 * skin); a sound attenuator's casing proud of the duct, framed shut at its
 * ends (bought in: no skin of the run's).
 */
function addInlineAccessoryMeshes(piece: DuctPiece, t: number, metal: THREE.Material, push: MeshPush): void {
  const d = piece.direction;
  const n = { x: -d.y, y: d.x };
  const z = piece.centreZ;
  const mid = { x: (piece.start.x + piece.end.x) / 2, y: (piece.start.y + piece.end.y) / 2 };
  const along = (distance: number) => ({ x: piece.start.x + d.x * distance, y: piece.start.y + d.y * distance });
  const round = piece.diameterMm !== undefined;
  if (piece.kind === 'attenuator') {
    const casing = piece.attenuator?.casingMm ?? ATTENUATOR_CASING_MM;
    const shell = material(DUCT_3D_COLORS.attenuator, 0.15, 0.6);
    for (const [at, step] of [[0, 1], [piece.lengthMm, -1]] as const) {
      // An end frame: the duct's section to the casing's, a millimetre along.
      if (round) {
        const inner = piece.diameterMm! / 2 + t;
        push('duct-accessories', shell, sweepCircularRings([{ point: along(at), z, radius: inner }, { point: along(at + step), z, radius: inner + casing }]));
      } else {
        const halfWidth = piece.widthMm / 2 + t;
        const halfHeight = piece.heightMm / 2 + t;
        push('duct-accessories', shell, sweepRectangularRings([
          { point: along(at), normal: n, halfWidth, halfHeight, centreZ: z },
          { point: along(at + step), normal: n, halfWidth: halfWidth + casing, halfHeight: halfHeight + casing, centreZ: z },
        ]));
      }
    }
    push('duct-accessories', shell, round
      ? sweepCircularRings([{ point: piece.start, z, radius: piece.diameterMm! / 2 + t + casing }, { point: piece.end, z, radius: piece.diameterMm! / 2 + t + casing }])
      : sweepRectangularTube([piece.start, piece.end], z, piece.widthMm / 2 + t + casing, piece.heightMm / 2 + t + casing));
    return;
  }
  if (round) addRoundPiece({ ...piece, kind: 'straight' }, t, metal, push);
  else push('duct-metal', metal, sweepRectangularTube([piece.start, piece.end], z, piece.widthMm / 2 + t, piece.heightMm / 2 + t));
  const size = piece.accessDoor?.sizeMm ?? 300;
  const door = material(DUCT_3D_COLORS.accessDoor, 0.2, 0.5);
  if (!round && piece.accessDoor?.face === 'bottom') {
    push('duct-door', door, orientedBox(new THREE.Vector3(mid.x, mid.y, z - piece.heightMm / 2 - t - 4), d, size, Math.min(size, piece.widthMm - 20), 8));
    return;
  }
  const half = (piece.diameterMm ?? piece.widthMm) / 2 + t;
  const tall = round ? Math.min(size, piece.diameterMm! * 0.7) : Math.min(size, piece.heightMm - 20);
  push('duct-door', door, orientedBox(new THREE.Vector3(mid.x + n.x * (half + 4), mid.y + n.y * (half + 4), z), d, size, 8, tall));
}

/** One piece's sheet metal and its accessories, with the sheet `t` thick (grown by the insulation for its skin). */
function addPieceMeshes(piece: DuctPiece, t: number, metal: THREE.Material, push: MeshPush): void {
  if (piece.kind === 'flex' && piece.flex) {
    addFlexMeshes(piece, push);
    return;
  }
  if (piece.kind === 'fire-damper') {
    addFireDamperMeshes(piece, t, metal, push);
    return;
  }
  if ((piece.kind === 'attenuator' || piece.kind === 'access-door') && !piece.vertical && !piece.frame) {
    addInlineAccessoryMeshes(piece, t, metal, push);
    return;
  }
  const path3 = piecePath3(piece);
  if (path3) {
    addVerticalPiece(piece, path3, t, metal, push);
    return;
  }
  if (isSquareToRound(piece)) {
    addSquareToRoundLevel(piece, t, metal, push);
    return;
  }
  if (piece.diameterMm !== undefined) {
    addRoundPiece(piece, t, metal, push);
    return;
  }
  const halfWidth = piece.widthMm / 2 + t;
  const halfHeight = piece.heightMm / 2 + t;
  if (piece.kind === 'end-cap') {
    const centre = new THREE.Vector3(piece.end.x, piece.end.y, piece.centreZ);
    push('duct-caps', material(DUCT_3D_COLORS.cap, 0.12, 0.55), orientedBox(centre, piece.direction, 2, 2 * halfWidth, 2 * halfHeight));
    return;
  }
  if (piece.kind === 'plenum' && piece.plenum) {
    // The box: its sides, the blank far face, and the back face round the duct inlet.
    const n = { x: -piece.direction.y, y: piece.direction.x };
    const sides: RectangularTakeoffOpening[] = piece.plenum.spigots.filter((spigot) => spigot.face !== 'end').map((spigot) => ({
      legIndex: piece.legIndex, side: spigot.direction.x * n.x + spigot.direction.y * n.y > 0 ? 1 : -1,
      centre: spigot.point, centreZ: spigot.centreZ, widthMm: spigot.openingMm, heightMm: spigot.openingMm, round: true,
    }));
    push('duct-metal', metal, rectangularStraightWithOpenings(piece, t, sides)
      ?? sweepRectangularTube([piece.start, piece.end], piece.centreZ, halfWidth, halfHeight));
    const caps = material(DUCT_3D_COLORS.cap, 0.12, 0.55);
    const endPanel = rectangularDuctPanel(2 * halfWidth, 2 * halfHeight, piece.plenum.spigots.filter((spigot) => spigot.face === 'end').map((spigot) => ({
      centre: { x: (spigot.point.x - piece.end.x) * n.x + (spigot.point.y - piece.end.y) * n.y, y: spigot.centreZ - piece.centreZ },
      widthMm: spigot.openingMm, heightMm: spigot.openingMm, round: true,
    })));
    const endBasis = new THREE.Matrix4().makeBasis(new THREE.Vector3(n.x, n.y, 0), new THREE.Vector3(0, 0, 1),
      new THREE.Vector3(piece.direction.x, piece.direction.y, 0));
    endBasis.setPosition(piece.end.x, piece.end.y, piece.centreZ);
    endPanel.applyMatrix4(endBasis);
    push('duct-caps', caps, endPanel);
    const bottom = piece.centreZ - halfHeight;
    const inletW = Math.min(piece.plenum.inletWidthMm, 2 * halfWidth);
    const inletH = Math.min(piece.plenum.inletHeightMm, 2 * halfHeight);
    const back = (across: number, up: number, width: number, height: number) => {
      if (width < 1 || height < 1) return;
      push('duct-caps', caps, orientedBox(new THREE.Vector3(piece.start.x + n.x * across, piece.start.y + n.y * across, up), piece.direction, 2, width, height));
    };
    back(0, bottom + inletH + (2 * halfHeight - inletH) / 2, 2 * halfWidth, 2 * halfHeight - inletH);
    const side = (2 * halfWidth - inletW) / 2;
    back(inletW / 2 + side / 2, bottom + inletH / 2, side, inletH);
    back(-(inletW / 2 + side / 2), bottom + inletH / 2, side, inletH);
    return;
  }
  if (piece.kind === 'connector') {
    const metalEdge = piece.connectorMetalMm ?? piece.lengthMm * 0.3;
    const d = piece.direction;
    const along = (distance: number) => ({ x: piece.start.x + d.x * distance, y: piece.start.y + d.y * distance });
    push('duct-metal', metal, sweepRectangularTube([piece.start, along(metalEdge)], piece.centreZ, halfWidth, halfHeight));
    push('duct-metal', metal, sweepRectangularTube([along(piece.lengthMm - metalEdge), piece.end], piece.centreZ, halfWidth, halfHeight));
    push('duct-fabric', material(DUCT_3D_COLORS.fabric, 0.05, 0.95),
      sweepRectangularTube([along(metalEdge), along(piece.lengthMm - metalEdge)], piece.centreZ, halfWidth + 6, halfHeight + 6));
    return;
  }
  if (piece.kind === 'transition') {
    const n = { x: -piece.direction.y, y: piece.direction.x };
    const neck = Math.min(piece.transition?.neckMm ?? 0, piece.lengthMm / 2);
    const at = (distance: number) => ({ x: piece.start.x + piece.direction.x * distance, y: piece.start.y + piece.direction.y * distance });
    const ring = (point: Point2D, width: number, height: number): DuctSweepRing => ({
      point, normal: n, halfWidth: width / 2 + t, halfHeight: height / 2 + t, centreZ: piece.bottomZ + height / 2,
    });
    push('duct-metal', metal, sweepRectangularRings([
      ring(piece.start, piece.widthMm, piece.heightMm), ring(at(neck), piece.widthMm, piece.heightMm),
      ring(at(piece.lengthMm - neck), piece.endWidthMm, piece.endHeightMm), ring(piece.end, piece.endWidthMm, piece.endHeightMm),
    ]));
    return;
  }
  if (piece.kind === 'takeoff' && piece.takeoff?.style === 'radius') {
    push('duct-metal', metal, radiusTakeoffShell(piece, t));
    return;
  }
  if (piece.kind === 'takeoff' && piece.takeoff && piece.takeoff.leadInMm > 0) {
    const u = piece.direction;
    const v = piece.takeoff.parentDirection;
    const lead = Math.min(piece.takeoff.leadInMm, piece.lengthMm);
    const n = { x: -u.y, y: u.x };
    const at = (a: number, b: number) => ({ x: piece.start.x + u.x * a + v.x * b, y: piece.start.y + u.y * a + v.y * b });
    push('duct-metal', metal, sweepRectangularRings([
      { point: at(0, -lead / 2), normal: n, halfWidth: halfWidth + lead / 2, halfHeight, centreZ: piece.centreZ },
      { point: at(lead, 0), normal: n, halfWidth, halfHeight, centreZ: piece.centreZ },
      { point: at(piece.lengthMm, 0), normal: n, halfWidth, halfHeight, centreZ: piece.centreZ },
    ]));
    return;
  }
  if (piece.kind === 'damper') {
    push('duct-metal', metal, sweepRectangularTube([piece.start, piece.end], piece.centreZ, halfWidth, halfHeight));
    const mid = new THREE.Vector3((piece.start.x + piece.end.x) / 2, (piece.start.y + piece.end.y) / 2, piece.centreZ);
    const accent = material(DUCT_3D_COLORS.damper, 0.2, 0.5);
    // SMACNA Fig. 2-12 single blade, or Fig. 2-13 opposed blades stacked over the height, drawn part open.
    const blades = piece.damper?.blades ?? 1;
    const chord = (2 * halfHeight - 6) / blades;
    const axis = new THREE.Vector3(-piece.direction.y, piece.direction.x, 0);
    for (let index = 0; index < blades; index += 1) {
      const centre = mid.clone().add(new THREE.Vector3(0, 0, -halfHeight + 3 + chord * (index + 0.5)));
      const blade = orientedBox(centre, piece.direction, 2, 2 * halfWidth - 6, chord);
      blade.applyMatrix4(new THREE.Matrix4().makeTranslation(-centre.x, -centre.y, -centre.z));
      blade.applyMatrix4(new THREE.Matrix4().makeRotationAxis(axis, (index % 2 === 0 ? 1 : -1) * Math.PI / 6));
      blade.applyMatrix4(new THREE.Matrix4().makeTranslation(centre.x, centre.y, centre.z));
      push('duct-accessories', accent, blade);
    }
    const n = { x: -piece.direction.y, y: piece.direction.x };
    push('duct-accessories', accent, orientedBox(
      mid.clone().add(new THREE.Vector3(n.x * (halfWidth + 25), n.y * (halfWidth + 25), 0)), piece.direction, 40, 50, 30));
    return;
  }
  if (piece.kind === 'split' && piece.split) {
    const split = piece.split;
    const parentHalfWidth = split.parentSection.widthMm / 2 + t;
    const parentHalfHeight = split.parentSection.heightMm / 2 + t;
    const centreZ = split.bottomZ + split.parentSection.heightMm / 2;
    if (split.style === 'wye') {
      // Round wye (SMACNA Fig. 3-5): a cone along each 45° leg from the main to its outlet, a disc on a capped leg.
      const mainRadius = split.parentSection.widthMm / 2 + t;
      for (const branch of split.branches) {
        const radius = branch.section.widthMm / 2 + t;
        push('duct-metal', metal, sweepCircularRings([
          { point: split.origin, z: centreZ, radius: mainRadius },
          { point: branch.outlet.point, z: branch.outlet.bottomZ + branch.section.heightMm / 2, radius },
        ]));
      }
      for (const side of split.cappedSides) {
        const out = { x: split.direction.x + split.normal.x * side, y: split.direction.y + split.normal.y * side };
        const length = Math.hypot(out.x, out.y) || 1;
        const reach = wyeLegLengthMm(split.parentSection.widthMm) / 2;
        const centre = new THREE.Vector3(split.origin.x + (out.x / length) * reach, split.origin.y + (out.y / length) * reach, centreZ);
        push('duct-metal', metal, sweepCircularRings([
          { point: split.origin, z: centreZ, radius: mainRadius }, { point: { x: centre.x, y: centre.y }, z: centreZ, radius: mainRadius * 0.8 },
        ]));
        push('duct-caps', material(DUCT_3D_COLORS.cap, 0.12, 0.55), roundDisc(centre, { x: out.x / length, y: out.y / length }, mainRadius * 0.8));
      }
      return;
    }
    if (split.style === 'bullhead') {
      const far = { x: split.origin.x + split.direction.x * split.depthMm, y: split.origin.y + split.direction.y * split.depthMm };
      push('duct-metal', metal, sweepRectangularTube([split.origin, far], centreZ, parentHalfWidth, parentHalfHeight));
      push('duct-caps', material(DUCT_3D_COLORS.cap, 0.12, 0.55),
        orientedBox(new THREE.Vector3(far.x, far.y, centreZ), split.direction, 2, 2 * parentHalfWidth, 2 * parentHalfHeight));
    } else if (split.smooth) {
      // A smooth Y: its one body (ductSmoothY); a shallower outlet's transition after its leg; a side with no branch
      // yet in the caps' colour, as every split shows one (a plate just proud of the body's, where its bends start).
      push('duct-metal', metal, smoothYShell(split, t));
      for (const branch of split.branches) {
        if (branch.transition) push('duct-metal', metal, splitTransitionShell(split, branch, t));
      }
      for (const plate of smoothYCapPlates(split.smooth, t)) {
        const centre = smoothYToPlan(split.origin, split.direction, { a: plate.a + 1, c: (plate.fromC + plate.toC) / 2 });
        push('duct-caps', material(DUCT_3D_COLORS.cap, 0.12, 0.55),
          orientedBox(new THREE.Vector3(centre.x, centre.y, centreZ), split.direction, 2, Math.abs(plate.fromC - plate.toC), 2 * parentHalfHeight));
      }
    } else {
      for (const branch of split.branches) {
        if (!branch.elbow) continue;
        if (branch.taper) {
          // A tapered leg: rings from the leg's width at its neck to the outlet's at its end, flat on the bottom.
          const samples = branch.taper.samples;
          const first = samples[0]!;
          const last = samples[samples.length - 1]!;
          const half = branch.leg.heightMm / 2;
          const ring = (point: Point2D, across: Point2D, halfWidthMm: number): DuctSweepRing => ({
            point, normal: across, halfWidth: halfWidthMm + t, halfHeight: half + t, centreZ: split.bottomZ + half,
          });
          push('duct-metal', metal, sweepRectangularRings([
            ring(branch.elbow.startPoint, first.across, first.halfWidthMm),
            ...samples.map((sample) => ring(sample.point, sample.across, sample.halfWidthMm)),
            ring(branch.outlet.point, last.across, last.halfWidthMm),
          ]));
          continue;
        }
        const elbow = branch.elbow;
        const path = [elbow.startPoint, ...sampleArc(elbow, elbow.centrelineRadiusMm, 12), elbow.endPoint];
        push('duct-metal', metal, sweepRectangularTube(path, split.bottomZ + branch.leg.heightMm / 2, branch.leg.widthMm / 2 + t, branch.leg.heightMm / 2 + t));
        if (branch.transition) push('duct-metal', metal, splitTransitionShell(split, branch, t));
      }
      if (split.splitter) {
        // The splitter between the legs.
        const { from, to } = split.splitter;
        const length = Math.hypot(to.x - from.x, to.y - from.y);
        if (length > 1) {
          push('duct-metal', metal, orientedBox(new THREE.Vector3((from.x + to.x) / 2, (from.y + to.y) / 2, centreZ), split.direction, length, 2, split.parentSection.heightMm));
        }
      }
      for (const side of split.cappedSides) {
        const n = split.normal;
        const centre = new THREE.Vector3(split.origin.x + n.x * side * parentHalfWidth / 2, split.origin.y + n.y * side * parentHalfWidth / 2, centreZ);
        push('duct-caps', material(DUCT_3D_COLORS.cap, 0.12, 0.55), orientedBox(centre, split.direction, 2, parentHalfWidth, 2 * parentHalfHeight));
      }
    }
    return;
  }
  push('duct-metal', metal, sweepRectangularTube(piecePath(piece), piece.centreZ, halfWidth, halfHeight));
}
/**
 * The outer surface of some of a run's pieces — a segment — in one geometry,
 * as its meshes draw them (the insulation's face where the run is insulated):
 * the proxy a 3D outline traces. Null when they draw nothing.
 */
export function ductPiecesOuterGeometry(plan: DuctFabricationPlan, pieceIndices: readonly number[]): THREE.BufferGeometry | null {
  const parts: THREE.BufferGeometry[] = [];
  const collect: MeshPush = (_name, _material, geometry) => {
    if (!geometry) return;
    const part = geometry.index ? geometry.toNonIndexed() : geometry;
    if (geometry.index) geometry.dispose();
    // An outline needs the surface only: positions (so every part merges).
    for (const name of Object.keys(part.attributes)) if (name !== 'position') part.deleteAttribute(name);
    parts.push(part);
  };
  const unused = new THREE.MeshBasicMaterial();
  for (const index of pieceIndices) {
    const piece = plan.pieces[index];
    if (!piece) continue;
    // As the run's meshes: no skin on the connector, a split other than a smooth Y, a flexible runout or a fire damper's sleeve.
    const skinned = plan.insulationMm > 0 && piece.kind !== 'connector' && (piece.kind !== 'split' || Boolean(piece.split?.smooth)) && piece.kind !== 'flex'
      && piece.kind !== 'fire-damper' && piece.kind !== 'attenuator';
    addPieceMeshes(piece, (piece.sheetThicknessMm ?? 1) + (skinned ? plan.insulationMm : 0), unused, collect);
  }
  unused.dispose();
  if (parts.length === 0) return null;
  const merged = parts.length === 1 ? parts[0]! : mergeGeometries(parts, false);
  if (parts.length > 1) parts.forEach((part) => part.dispose());
  return merged ?? null;
}

/** Build the run's meshes into `group` (which must sit at the world origin). */
export function addDuctRunMeshes(group: THREE.Group, element: HvacElement, context: DuctMeshContext): DuctFabricationPlan | null {
  const settings = context.ductSettings ?? DEFAULT_SETTINGS;
  const plan = getDuctRunPlan(element, context.allElements, settings);
  if (!plan) return null;
  const buckets = new Map<string, { material: THREE.Material; parts: THREE.BufferGeometry[] }>();
  const push = (name: string, mat: THREE.Material, geometry: THREE.BufferGeometry | null) => {
    if (!geometry) return;
    const bucket = buckets.get(name) ?? { material: mat, parts: [] };
    const part = geometry.index ? geometry.toNonIndexed() : geometry;
    if (geometry.index) geometry.dispose();
    // Position and normal only: boxes and discs carry UVs the swept shells do not, and a bucket must merge.
    if (part.getAttribute('uv')) part.deleteAttribute('uv');
    bucket.parts.push(part);
    buckets.set(name, bucket);
  };
  // Low metalness: the scene has no environment map, and a metallic material
  // without one renders near-black instead of galvanised grey.
  const metal = material(plan.status === 'error' ? DUCT_3D_COLORS.galvanisedError : DUCT_3D_COLORS.galvanised, 0.12, 0.5);
  const openings = rectangularTakeoffOpenings(plan, context.allElements, settings);
  const addPiece = (piece: DuctPiece, thickness: number, mat: THREE.Material, emit: MeshPush) => {
    const opened = piece.kind === 'straight' && piece.diameterMm === undefined && !piece.vertical && !piece.frame
      ? rectangularStraightWithOpenings(piece, thickness, openings) : null;
    if (opened) emit('duct-metal', mat, opened);
    else addPieceMeshes(piece, thickness, mat, emit);
  };
  for (const piece of plan.pieces) addPiece(piece, piece.sheetThicknessMm ?? 1, metal, push);
  // NBR: a black skin at the insulation's outer face over every piece but the flexible connector. Outdoors (before the
  // roof or the outside wall: plan.outdoor), its own thickness under aluminium cladding with its laps, a straight split
  // where it goes in. A rubber box over every flange, the flange's projection proud of the duct's rubber (Armacell).
  if (plan.insulationMm > 0) {
    const skin = material(DUCT_3D_COLORS.insulation, 0, 0.92);
    // (Low metalness, as the galvanised sheet's: with no environment map a metallic material renders dark.)
    const clad = material(DUCT_3D_COLORS.cladding, 0.1, 0.3);
    const lap = material(DUCT_3D_COLORS.claddingLap, 0.1, 0.4);
    const skinPush = (outer: THREE.Material, bucket: string): MeshPush => (name, mat, geometry) => {
      if (name === 'duct-metal' || name === 'duct-caps') push(bucket, outer, geometry);
      // An access door stands on the skin (the one on the sheet is inside it).
      else if (name === 'duct-door') push(name, mat, geometry);
      else geometry?.dispose();
    };
    const indoors = skinPush(skin, 'duct-insulation');
    const outdoors = skinPush(clad, 'duct-cladding');
    const outdoor = plan.outdoor ?? null;
    const cladded = (part: DuctPiece, thicknessMm: number) => {
      const t = (part.sheetThicknessMm ?? 1) + thicknessMm + CLADDING_MM;
      addPieceMeshes(part, t, clad, outdoors);
      addCladdingLaps(part, t, lap, push);
    };
    for (const piece of plan.pieces) {
      // The connector must flex; a flexible runout carries its own jacket; a fire damper's sleeve is fire-stopped bare.
      if (!pieceInsulated(piece)) continue;
      const share = outdoor ? outdoorShare(piece, outdoor.toStationMm) : 0;
      if (outdoor && share > 0 && share < 1 && piece.kind === 'straight' && !piece.frame) {
        cladded(straightPart(piece, piece.stationStartMm, outdoor.toStationMm), outdoor.thicknessMm);
        addPieceMeshes(straightPart(piece, outdoor.toStationMm, piece.stationEndMm), (piece.sheetThicknessMm ?? 1) + plan.insulationMm, skin, indoors);
      } else if (outdoor && share > 0.5) {
        cladded(piece, outdoor.thicknessMm);
      } else {
        addPiece(piece, (piece.sheetThicknessMm ?? 1) + plan.insulationMm, skin, indoors);
      }
    }
    const box = material(DUCT_3D_COLORS.flangeBox, 0, 0.9);
    for (const joint of plan.joints) {
      if (joint.kind !== 'flange') continue;
      const projection = flangeProjectionMm(joint.hardware);
      if (projection <= 0) continue;
      const outside = outdoor !== null && joint.stationMm < outdoor.toStationMm;
      const height = projection + (outside ? outdoor.thicknessMm + CLADDING_MM : plan.insulationMm);
      const along = 2 * projection + FLANGE_BOX_MARGIN_MM;
      const frame = joint.vertical ? flatFlangeFrame(joint, height, along) : flangeFrame(joint, height, along);
      for (const part of frame) push(outside ? 'duct-cladding-boxes' : 'duct-flange-boxes', outside ? clad : box, part);
    }
  }
  for (const joint of plan.joints) {
    if (joint.hardware?.system === 'round-slip' || joint.hardware?.system === 'round-takeoff') {
      // Round slip joint: an RT-1 sleeve (102 mm) or an RT-5 crimp bead just proud of the duct.
      if (joint.hardware.system === 'round-takeoff') continue;
      const sleeve = (joint.hardware.sleeves ?? 0) > 0;
      const reach = sleeve ? 51 : 6;
      const radius = joint.outerWidthMm / 2 + 1.5;
      if (joint.vertical) {
        const at = (dz: number): DuctPoint3 => ({ x: joint.point.x, y: joint.point.y, z: joint.centreZ + dz });
        push('duct-flanges', material(DUCT_3D_COLORS.flange, 0.15, 0.5),
          sweepCircularPath3([at(-reach), at(reach)], radius, { x: -joint.direction.y, y: joint.direction.x }));
        continue;
      }
      const along = (distance: number) => ({ x: joint.point.x + joint.direction.x * distance, y: joint.point.y + joint.direction.y * distance });
      push('duct-flanges', material(DUCT_3D_COLORS.flange, 0.15, 0.5), sweepCircularRings([
        { point: along(-reach), z: joint.centreZ, radius }, { point: along(reach), z: joint.centreZ, radius },
      ]));
      continue;
    }
    const flange = flangeHeight(joint);
    if (!flange) continue;
    const mat = material(flange.angle ? DUCT_3D_COLORS.angle : DUCT_3D_COLORS.flange, 0.15, 0.5);
    const frame = joint.vertical ? flatFlangeFrame(joint, flange.height, flange.thickness) : flangeFrame(joint, flange.height, flange.thickness);
    for (const part of frame) push('duct-flanges', mat, part);
  }
  // Wall sleeves: a collar of the opening's size at each face of every wall the run passes through.
  const sleeve = material(DUCT_3D_COLORS.sleeve, 0.15, 0.6);
  for (const penetration of plan.penetrations) {
    const half = (penetration.toStationMm - penetration.fromStationMm) / 2;
    const centreZ = penetration.bottomZ + (penetration.diameterMm ?? penetration.heightMm) / 2;
    for (const side of [-1, 1]) {
      const face = { x: penetration.point.x + penetration.direction.x * side * half, y: penetration.point.y + penetration.direction.y * side * half };
      const out = { x: face.x + penetration.direction.x * side * 12, y: face.y + penetration.direction.y * side * 12 };
      push('duct-sleeves', sleeve, penetration.opening.round
        ? sweepCircularRings([{ point: face, z: centreZ, radius: penetration.opening.widthMm / 2 }, { point: out, z: centreZ, radius: penetration.opening.widthMm / 2 }])
        : sweepRectangularTube([face, out], centreZ, penetration.opening.widthMm / 2, penetration.opening.heightMm / 2));
    }
  }
  // A drop's own curb on the roof: an upstand of four rails round its opening, from the roof's top.
  for (const roof of plan.roofPenetrations ?? []) {
    if (!roof.curb) continue;
    const along = roof.direction;
    const across = { x: -along.y, y: along.x };
    const rail = roof.curb.railMm;
    const halfAlong = roof.opening.heightMm / 2 + rail / 2;
    const halfAcross = roof.opening.widthMm / 2 + rail / 2;
    const z = roof.roofTopZ + roof.curb.heightMm / 2;
    const at = (a: number, c: number) => new THREE.Vector3(roof.point.x + along.x * a + across.x * c, roof.point.y + along.y * a + across.y * c, z);
    for (const side of [-1, 1]) {
      push('duct-sleeves', sleeve, orientedBox(at(side * halfAlong, 0), along, rail, 2 * halfAcross + rail, roof.curb.heightMm));
      push('duct-sleeves', sleeve, orientedBox(at(0, side * halfAcross), along, 2 * halfAlong - rail, rail, roof.curb.heightMm));
    }
  }
  if (settings.showSupports) addDuctSupportMeshes(getDuctSupportPlan(plan, context.allElements, settings), push, plan.insulationMm);
  addOpenEndMeshes(plan.spec, push);
  for (const [name, bucket] of buckets) {
    const merged = bucket.parts.length === 1 ? bucket.parts[0]! : mergeGeometries(bucket.parts, false);
    if (bucket.parts.length > 1) bucket.parts.forEach((part) => part.dispose());
    if (!merged) continue;
    const mesh = new THREE.Mesh(merged, bucket.material);
    mesh.name = name;
    mesh.renderOrder = 16;
    group.add(mesh);
  }
  group.userData.ductPlanStatus = plan.status;
  return plan;
}

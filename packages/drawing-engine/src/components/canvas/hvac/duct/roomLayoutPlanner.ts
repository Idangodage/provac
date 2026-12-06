/**
 * Coordinated MEP Room Layout Planner.
 *
 * Synthesizes technically proper, ASHRAE ADPI-aware and SMACNA-routable room
 * layouts for ceiling-concealed ducted units (`ducted-ac`) and packaged units
 * (`packaged-ac`) when an initial user layout cannot be auto-routed cleanly or
 * suffers from air short-circuiting / trunk-street crowding.
 *
 * Key engineering invariants enforced on every candidate layout:
 *  1. Strictly segregated Supply (`SA`) and Return (`RA`) zones on opposite
 *     sides of horizontal ducted units — zero terminals behind either collar,
 *     and return grilles separated from supply diffusers by at least
 *     `settings.returnSupplyMinGapMm` (eliminating `DU_SHORT_CIRCUIT`).
 *  2. Clear central main-trunk street (`|across| >= streetHalfMm`, >= 1,650 mm
 *     where room width permits) along both `SA` and `RA` collar axes so zoned
 *     and tree duct routers never encounter `under-main` terminals or doubling
 *     back (`DU_AUTO_DOUBLE_BACK`).
 *  3. Symmetric multi-row ceiling grids on the 300 mm tile module, clear of
 *     walls (`>= 900 mm`), unit service zones (`>= 900 mm + halfFace`), and
 *     fixed room obstacles, scored against ASHRAE Handbook Fundamentals ADPI
 *     throw-to-characteristic-length (`T50/L`) targets.
 *  4. Multi-unit hall partitioning: when multiple unlocked ducted units share
 *     one large hall, the hall is partitioned into non-overlapping capacity-
 *     weighted strips and unlocked terminals are balanced proportionally.
 *  5. Respects `locked` units and terminals at all times.
 *
 * Pure module: elements, rooms, walls and settings in -> ranked candidates out.
 */
import type { HvacElement, Point2D, Room, Wall } from '../../../../types';
import { isPointInPolygon } from '../../../../utils/geometry';
import { isCondensateGully, isCondensatePipe, readCondensateGullySpec } from '../condensate/condensateTypes';
import { unitBandObstacles, unitPoseFits, UNIT_SERVICE_SPACE_MM } from '../move/unitPlacement';
import { ORIENTATION_SET_BY } from '../unitOrientation';

import { isAirSystemUnit, isPackagedUnit } from './airSystemUnits';
import { airDistribution, edgeDistanceMm, polygonAreaM2, typicalThrowM, type AirDistribution } from './ductAirDistribution';
import { resolveUnitAirPorts, type DuctAirPort } from './ductAirPorts';
import { analyseAirSystems } from './ductAirSystems';
import { ductWallsFromWalls } from './ductBuilding';
import { boxOf, footprintOf } from './ductCollarReroute';
import type { DuctDesignSettings } from './ductSettings';
import { basisAirflowM3h } from './ductSystemSizing';
import { isDuctTerminalElement, nextTerminalTag, readDuctTerminalSpec, terminalCeilingPlane } from './ductTerminals';
import { isDuctElement, type DuctService } from './ductTypes';
import { catalogueTerminals, terminalShortfall } from './ductUnitAdvice';
import {
  centreOf,
  rectangleDistance,
  roomAt,
  roomLoadWm2,
  TERMINAL_BODY_CLEARANCE_MM,
  TERMINAL_GRID_STEP_MM,
  TERMINAL_WALL_CLEARANCE_MM,
} from './terminalPlacement';

/** Minimum clear lead from a collar lip to the first terminal row (mm). */
const MIN_COLLAR_ROW_AHEAD_MM = 1800;
/** Preferred clear lead from a supply collar lip when room depth allows (mm). */
const PREFERRED_SUPPLY_AHEAD_MM = 2200;
/** Preferred clear lead from a return collar lip when room depth allows (mm). */
const PREFERRED_RETURN_AHEAD_MM = 1800;
/** Wall margin kept from terminal centres (mm: >= TERMINAL_WALL_CLEARANCE_MM + half-tile margin). */
const LAYOUT_WALL_MARGIN_MM = Math.max(900, TERMINAL_WALL_CLEARANCE_MM + 100);
/** Unit-casing margin kept from terminal centres (mm). */
const LAYOUT_UNIT_MARGIN_MM = 1000;
/** Minimum half-width of the central trunk street kept clear of terminals (`zonedDesign.ts` UNDER_MARGIN_MM = 1500). */
const MIN_TRUNK_STREET_HALF_MM = 1600;
const PREFERRED_TRUNK_STREET_HALF_MM = 1850;
/** Maximum diffuser rows considered along a deep hall. */
const MAX_LAYOUT_ROWS = 8;
/** Sampling step when measuring a room polygon's usable cross-span at a row depth (mm). */
const SPAN_SAMPLE_STEP_MM = 100;
/** Margin added on top of `settings.returnSupplyMinGapMm` so face-to-face outline gap passes cleanly (mm). */
const SHORT_CIRCUIT_FACE_BUFFER_MM = 750;

export interface RoomStripClip {
  axis: 'x' | 'y';
  min: number;
  max: number;
}

export interface UnitRoomLayoutCandidate {
  unitId: string;
  /** Proposed unit element (with updated `position`, `rotation`, and `orientationSetBy` if moved/turned). */
  unitPose: HvacElement;
  unitMoved: boolean;
  unitTurnedDeg: 0 | 90 | 180 | 270;
  /** Target centres for existing unlocked terminals (`terminalId -> centre`). */
  terminalPlaces: Map<string, Point2D>;
  /** Existing unlocked terminals updated in-place (re-necked and/or reassigned to `unitId`, positioned at target). */
  terminalUpdates: HvacElement[];
  /** Newly created catalogue terminals when `allowAddAndReneck` resolved a velocity shortfall. */
  addedTerminals: HvacElement[];
  /** Chosen supply/return neck sizes when re-necked or added. */
  supplyNeckMm: number | null;
  returnNeckMm: number | null;
  /** ASHRAE ADPI evaluation of the supply diffuser grid, when applicable. */
  air: AirDistribution | null;
  /** Engineering quality score (lower is better). */
  score: number;
  /** Human-readable engineering summary of the layout archetype. */
  archetypeLabel: string;
}

export interface PlanUnitRoomLayoutsOptions {
  /** Whether this unit is allowed to relocate/turn across its room (false when piped by hand or locked). */
  canRelocateUnit?: boolean;
  /** Whether undersized/insufficient terminal sets may be re-necked and supplemented to meet neck velocity limits. */
  allowAddAndReneck?: boolean;
  /** Optional explicit terminal IDs belonging to this unit (after multi-unit room balancing). */
  assignedTerminalIds?: readonly string[];
  /** Optional sub-zone clip when multiple units share one large room. */
  stripClip?: RoomStripClip | null;
  /** Maximum ranked candidates returned (default 5). */
  maxCandidates?: number;
  /** ID generator for any newly added terminals. */
  newId?: () => string;
}

export interface MultiUnitRoomPlan {
  roomId: string;
  unitIds: string[];
  /** Balanced terminal IDs per unit (`unitId -> terminalIds`). */
  terminalsByUnit: Map<string, string[]>;
  /** Non-overlapping sub-zone clips per unit (`unitId -> clip`). */
  stripsByUnit: Map<string, RoomStripClip>;
  /** Terminals reassigned from one unit to another (`terminalId -> newUnitId`). */
  reassignments: Map<string, string>;
}

interface BBox {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

const snapGrid = (value: number, step = TERMINAL_GRID_STEP_MM): number => Math.round(value / step) * step;

const normDeg = (deg: number): number => (((Math.round(deg) % 360) + 360) % 360);

function isLocked(element: Pick<HvacElement, 'properties'> | undefined): boolean {
  return element?.properties?.locked === true;
}

function bboxOfPoints(points: readonly Point2D[]): BBox {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return { minX, minY, maxX, maxY };
}

/**
 * Resolves the room polygon for `unit` and its `terminals`. Falls back to a
 * synthetic room derived from enclosing walls or equipment envelope when the
 * drawing has unclosed walls and no detected `Room` polygon at the unit.
 */
export function resolveUnitLayoutRoom(
  unit: HvacElement,
  terminals: readonly HvacElement[],
  rooms: readonly Room[],
  walls: readonly Wall[],
): Room | null {
  const direct = roomAt(rooms, centreOf(unit));
  if (direct) return direct;

  // Packaged rooftop units or units near a boundary: pick the room holding most of their terminals.
  const counts = new Map<Room, number>();
  for (const terminal of terminals) {
    const found = roomAt(rooms, centreOf(terminal));
    if (found) counts.set(found, (counts.get(found) ?? 0) + 1);
  }
  if (counts.size > 0) {
    return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]![0];
  }

  // Fallback synthetic rectangular room bounded by nearest enclosing walls around unit + terminals.
  const pts = [centreOf(unit), ...terminals.map(centreOf)];
  if (pts.length < 2) return null;
  const raw = bboxOfPoints(pts);
  let minX = raw.minX - 1800;
  let maxX = raw.maxX + 1800;
  let minY = raw.minY - 1800;
  let maxY = raw.maxY + 1800;

  const midX = (raw.minX + raw.maxX) / 2;
  const midY = (raw.minY + raw.maxY) / 2;
  let westWall: number | null = null;
  let eastWall: number | null = null;
  let northWall: number | null = null;
  let southWall: number | null = null;

  for (const wall of walls) {
    const wxMin = Math.min(wall.startPoint.x, wall.endPoint.x);
    const wxMax = Math.max(wall.startPoint.x, wall.endPoint.x);
    const wyMin = Math.min(wall.startPoint.y, wall.endPoint.y);
    const wyMax = Math.max(wall.startPoint.y, wall.endPoint.y);
    const halfT = (wall.thickness ?? 150) / 2;
    // Vertical wall spanning midY
    if (wxMax - wxMin < 300 && wyMin <= midY + 600 && wyMax >= midY - 600) {
      const x = (wxMin + wxMax) / 2;
      if (x <= raw.minX + 600 && (westWall === null || x > westWall)) westWall = x + halfT;
      if (x >= raw.maxX - 600 && (eastWall === null || x < eastWall)) eastWall = x - halfT;
    }
    // Horizontal wall spanning midX
    if (wyMax - wyMin < 300 && wxMin <= midX + 600 && wxMax >= midX - 600) {
      const y = (wyMin + wyMax) / 2;
      if (y <= raw.minY + 600 && (northWall === null || y > northWall)) northWall = y + halfT;
      if (y >= raw.maxY - 600 && (southWall === null || y < southWall)) southWall = y - halfT;
    }
  }
  if (westWall !== null) minX = westWall;
  if (eastWall !== null) maxX = eastWall;
  if (northWall !== null) minY = northWall;
  if (southWall !== null) maxY = southWall;
  if (maxX - minX < 3600 || maxY - minY < 3600) return null;

  return {
    id: `synthetic-room-${unit.id}`,
    name: 'Room',
    wallIds: [],
    vertices: [
      { x: minX, y: minY },
      { x: maxX, y: minY },
      { x: maxX, y: maxY },
      { x: minX, y: maxY },
    ],
  } as unknown as Room;
}

/**
 * Clips a room polygon to a sub-zone strip (`x in [min, max]` or `y in [min, max]`)
 * using Sutherland-Hodgman half-plane clipping so `unitPoseFits` and `edgeDistanceMm`
 * treat inter-unit strip boundaries with clean clearance.
 */
function clipPolygonAxis(vertices: readonly Point2D[], strip: RoomStripClip): Point2D[] {
  const clipHalf = (poly: readonly Point2D[], inside: (p: Point2D) => boolean, intersect: (a: Point2D, b: Point2D) => Point2D): Point2D[] => {
    if (!poly.length) return [];
    const out: Point2D[] = [];
    for (let i = 0; i < poly.length; i += 1) {
      const cur = poly[i]!;
      const prev = poly[(i + poly.length - 1) % poly.length]!;
      const curIn = inside(cur);
      const prevIn = inside(prev);
      if (curIn) {
        if (!prevIn) out.push(intersect(prev, cur));
        out.push(cur);
      } else if (prevIn) {
        out.push(intersect(prev, cur));
      }
    }
    return out;
  };

  if (strip.axis === 'x') {
    const left = clipHalf(
      vertices,
      (p) => p.x >= strip.min,
      (a, b) => ({ x: strip.min, y: a.y + ((b.y - a.y) * (strip.min - a.x)) / (b.x - a.x || 1) }),
    );
    return clipHalf(
      left,
      (p) => p.x <= strip.max,
      (a, b) => ({ x: strip.max, y: a.y + ((b.y - a.y) * (strip.max - a.x)) / (b.x - a.x || 1) }),
    );
  }
  const top = clipHalf(
    vertices,
    (p) => p.y >= strip.min,
    (a, b) => ({ x: a.x + ((b.x - a.x) * (strip.min - a.y)) / (b.y - a.y || 1), y: strip.min }),
  );
  return clipHalf(
    top,
    (p) => p.y <= strip.max,
    (a, b) => ({ x: a.x + ((b.x - a.x) * (strip.max - a.y)) / (b.y - a.y || 1), y: strip.max }),
  );
}

/**
 * Partitions rooms shared by multiple target ducted units into non-overlapping
 * airflow-weighted sub-zones and balances unlocked room terminals across the units.
 */
export function partitionMultiUnitRooms(
  scene: readonly HvacElement[],
  rooms: readonly Room[],
  targetUnitIds: ReadonlySet<string>,
): Map<string, MultiUnitRoomPlan> {
  const analysis = analyseAirSystems(scene, rooms);
  const byRoom = new Map<string, { room: Room; units: HvacElement[] }>();

  for (const system of analysis.systems) {
    if (!targetUnitIds.has(system.unit.id) || isLocked(system.unit)) continue;
    const members = [...system.supply.members, ...system.return.members].map((m) => m.terminal);
    const room = resolveUnitLayoutRoom(system.unit, members, rooms, []);
    if (!room || room.id.startsWith('synthetic-room-')) continue;
    const entry = byRoom.get(room.id) ?? { room, units: [] };
    entry.units.push(system.unit);
    byRoom.set(room.id, entry);
  }

  const out = new Map<string, MultiUnitRoomPlan>();
  for (const [roomId, { room, units }] of byRoom) {
    if (units.length < 2) continue;
    const box = bboxOfPoints(room.vertices);
    const spanX = box.maxX - box.minX;
    const spanY = box.maxY - box.minY;
    const axis: 'x' | 'y' = spanX >= spanY ? 'x' : 'y';
    const ordered = [...units].sort((a, b) => (axis === 'x' ? centreOf(a).x - centreOf(b).x : centreOf(a).y - centreOf(b).y));
    const weights = ordered.map((unit) => Math.max(600, basisAirflowM3h(unit, { airflowM3h: null, fanSpeed: 'hi' }).airflowM3h ?? 1800));
    const totalWeight = weights.reduce((acc, w) => acc + w, 0);
    const startCoord = axis === 'x' ? box.minX : box.minY;
    const totalSpan = axis === 'x' ? spanX : spanY;

    const stripsByUnit = new Map<string, RoomStripClip>();
    let cursor = startCoord;
    ordered.forEach((unit, idx) => {
      const share = (totalSpan * weights[idx]!) / totalWeight;
      const next = idx === ordered.length - 1 ? startCoord + totalSpan : cursor + share;
      // Leave a 250 mm inter-zone buffer on interior seams so adjacent units' branches stay well apart.
      const min = idx === 0 ? cursor : cursor + 250;
      const max = idx === ordered.length - 1 ? next : next - 250;
      stripsByUnit.set(unit.id, { axis, min, max });
      cursor = next;
    });

    // Gather all unlocked terminals inside this room that belong to any of these units (or are unassigned in this room).
    const unitSet = new Set(ordered.map((u) => u.id));
    const terminalsByUnit = new Map<string, string[]>(ordered.map((u) => [u.id, []]));
    const reassignments = new Map<string, string>();

    const roomTerminals = scene.filter((el) => {
      if (!isDuctTerminalElement(el)) return false;
      const owner = (el.properties?.airSystem as { unitId?: unknown } | undefined)?.unitId;
      if (typeof owner === 'string' && unitSet.has(owner)) return true;
      return !owner && isPointInPolygon(centreOf(el), room.vertices);
    });

    // Locked terminals keep their current owner; unlocked terminals are apportioned proportionally by service along `axis`.
    for (const service of ['supply', 'return'] as const) {
      const serviceTerms = roomTerminals.filter((t) => readDuctTerminalSpec(t)?.service === service);
      const lockedTerms = serviceTerms.filter(isLocked);
      const unlockedTerms = serviceTerms
        .filter((t) => !isLocked(t))
        .sort((a, b) => (axis === 'x' ? centreOf(a).x - centreOf(b).x : centreOf(a).y - centreOf(b).y));

      for (const lt of lockedTerms) {
        const owner = (lt.properties?.airSystem as { unitId?: unknown } | undefined)?.unitId;
        if (typeof owner === 'string' && terminalsByUnit.has(owner)) {
          terminalsByUnit.get(owner)!.push(lt.id);
        }
      }

      const totalCount = unlockedTerms.length;
      if (!totalCount) continue;
      const quotas = weights.map((w) => Math.floor((totalCount * w) / totalWeight));
      let rem = totalCount - quotas.reduce((a, b) => a + b, 0);
      const remainders = weights
        .map((w, idx) => ({ idx, frac: (totalCount * w) / totalWeight - quotas[idx]! }))
        .sort((a, b) => b.frac - a.frac);
      for (let k = 0; k < rem; k += 1) quotas[remainders[k]!.idx]! += 1;

      let offset = 0;
      ordered.forEach((unit, idx) => {
        const slice = unlockedTerms.slice(offset, offset + quotas[idx]!);
        offset += quotas[idx]!;
        for (const term of slice) {
          terminalsByUnit.get(unit.id)!.push(term.id);
          const prevOwner = (term.properties?.airSystem as { unitId?: unknown } | undefined)?.unitId;
          if (prevOwner !== unit.id) reassignments.set(term.id, unit.id);
        }
      });
    }

    out.set(roomId, {
      roomId,
      unitIds: ordered.map((u) => u.id),
      terminalsByUnit,
      stripsByUnit,
      reassignments,
    });
  }
  return out;
}

/** Points toward outdoor units and condensate gullies so unit placement prefers the service-core side of a hall. */
function collectServiceAttractors(scene: readonly HvacElement[]): Point2D[] {
  const points: Point2D[] = [];
  for (const el of scene) {
    if (el.type === 'outdoor-unit') points.push(centreOf(el));
    else if (isCondensateGully(el)) points.push(readCondensateGullySpec(el).connectionPoint);
  }
  return points;
}

/** Fixed ceiling-plane bodies that neither belong to the unit's movable terminals nor are pipes/ducts in the void. */
function fixedCeilingBodies(scene: readonly HvacElement[], unitId: string, movableTerminalIds: ReadonlySet<string>): HvacElement[] {
  return scene.filter(
    (el) =>
      el.id !== unitId &&
      !movableTerminalIds.has(el.id) &&
      el.width > 0 &&
      el.depth > 0 &&
      el.type !== 'refrigerant-pipe' &&
      el.type !== 'refrigerant-branch-kit' &&
      !isDuctElement(el) &&
      !isCondensatePipe(el) &&
      !isCondensateGully(el),
  );
}

/** Longest continuous interior stretch across `[ -span, +span ]` at `ahead` in front of `origin` along `n`. */
function rowCrossStretch(
  origin: Point2D,
  n: Point2D,
  t: Point2D,
  ahead: number,
  vertices: Point2D[],
  wallMarginMm: number,
  spanLimitMm: number,
): { from: number; to: number } | null {
  let best: { from: number; to: number } | null = null;
  let cur: { from: number; to: number } | null = null;
  for (let across = -spanLimitMm; across <= spanLimitMm; across += SPAN_SAMPLE_STEP_MM) {
    const p = { x: origin.x + n.x * ahead + t.x * across, y: origin.y + n.y * ahead + t.y * across };
    if (isPointInPolygon(p, vertices) && edgeDistanceMm(p, vertices) >= wallMarginMm) {
      cur = cur ? { from: cur.from, to: across } : { from: across, to: across };
      if (!best || cur.to - cur.from > best.to - best.from) best = { ...cur };
    } else {
      cur = null;
    }
  }
  return best && best.to >= best.from ? best : null;
}

/** Places `count` stations evenly inside `[from, to]`, respecting `gapMm`. */
function stationsInBand(from: number, to: number, count: number, gapMm: number): number[] | null {
  if (count <= 0) return [];
  const width = to - from;
  if (count === 1) return width >= 0 ? [(from + to) / 2] : null;
  if (width < (count - 1) * gapMm * 0.92) return null;
  const step = width / count;
  if (step >= gapMm) {
    return Array.from({ length: count }, (_, k) => from + (k + 0.5) * step);
  }
  const edgeStep = width / (count - 1);
  if (edgeStep < gapMm * 0.95) return null;
  return Array.from({ length: count }, (_, k) => from + k * edgeStep);
}

/**
 * Generates `count` cross-axis coordinates at a given `ahead` row, splitting
 * them into Left (`<= -streetHalfMm`) and Right (`>= +streetHalfMm`) banks
 * whenever the room width supports a clear central trunk street.
 */
function rowStationsWithTrunkStreet(
  stretch: { from: number; to: number },
  count: number,
  gapMm: number,
  preferLeftExtra: boolean,
): { acrossList: number[]; streetCleared: boolean } | null {
  if (count <= 0) return { acrossList: [], streetCleared: true };
  const totalWidth = stretch.to - stretch.from;

  // Attempt dual-bank trunk-street layout first (leaves |across| >= streetHalfMm completely clear for the main!).
  for (const streetHalf of [PREFERRED_TRUNK_STREET_HALF_MM, MIN_TRUNK_STREET_HALF_MM]) {
    const leftFrom = stretch.from;
    const leftTo = Math.min(stretch.to, -streetHalf);
    const rightFrom = Math.max(stretch.from, streetHalf);
    const rightTo = stretch.to;
    const hasLeft = leftTo >= leftFrom;
    const hasRight = rightTo >= rightFrom;

    if (hasLeft && hasRight) {
      const extraLeft = count % 2 === 1 ? (preferLeftExtra ? 1 : 0) : 0;
      const leftCount = Math.floor(count / 2) + extraLeft;
      const rightCount = count - leftCount;
      const leftStations = stationsInBand(leftFrom, leftTo, leftCount, gapMm);
      const rightStations = stationsInBand(rightFrom, rightTo, rightCount, gapMm);
      if (leftStations && rightStations) {
        return { acrossList: [...leftStations, ...rightStations], streetCleared: true };
      }
    } else if (hasLeft && !hasRight) {
      const onlyLeft = stationsInBand(leftFrom, leftTo, count, gapMm);
      if (onlyLeft) return { acrossList: onlyLeft, streetCleared: true };
    } else if (hasRight && !hasLeft) {
      const onlyRight = stationsInBand(rightFrom, rightTo, count, gapMm);
      if (onlyRight) return { acrossList: onlyRight, streetCleared: true };
    }
  }

  // Narrow-room fallback: offset single column clear of across = 0 if count == 1, else equal strips across usable width.
  if (count === 1) {
    const side = Math.abs(stretch.to) >= Math.abs(stretch.from)
      ? Math.min(stretch.to, Math.max(stretch.from, 900))
      : Math.max(stretch.from, Math.min(stretch.to, -900));
    return { acrossList: [side], streetCleared: Math.abs(side) >= 900 };
  }
  const fallback = stationsInBand(stretch.from, stretch.to, count, gapMm);
  if (!fallback || totalWidth < 0) return null;
  const streetCleared = fallback.every((c) => Math.abs(c) >= MIN_TRUNK_STREET_HALF_MM - 100);
  return { acrossList: fallback, streetCleared };
}

/** Snaps a point to the 300 mm grid or nearby 150 mm shift while staying valid. */
function snapValidPoint(
  raw: Point2D,
  valid: (p: Point2D) => boolean,
  already: readonly Point2D[],
  gapMm: number,
): Point2D | null {
  const gx = snapGrid(raw.x);
  const gy = snapGrid(raw.y);
  const offsets = [0, TERMINAL_GRID_STEP_MM, -TERMINAL_GRID_STEP_MM, 150, -150, 450, -450];
  let best: { p: Point2D; dist: number } | null = null;
  for (const dx of offsets) {
    for (const dy of offsets) {
      const p = { x: gx + dx, y: gy + dy };
      if (!valid(p)) continue;
      if (already.some((other) => Math.hypot(p.x - other.x, p.y - other.y) < gapMm - 20)) continue;
      const dist = Math.hypot(p.x - raw.x, p.y - raw.y);
      if (!best || dist < best.dist) best = { p, dist };
    }
  }
  return best?.p ?? null;
}

/** Synthesizes the best multi-row terminal grid ahead of `origin` along `n` inside `vertices`. */
function synthesizeServiceGrid(params: {
  origin: Point2D;
  n: Point2D;
  vertices: Point2D[];
  count: number;
  minAheadMm: number;
  maxAheadMm: number;
  gapMm: number;
  halfFaceMm: number;
  unitPose: HvacElement;
  fixedBodies: readonly HvacElement[];
  keepAwayPoints: readonly Point2D[];
  keepAwayMinMm: number;
  judgeAir: ((points: readonly Point2D[]) => AirDistribution | null) | null;
}): { points: Point2D[]; air: AirDistribution | null; streetPenalty: number; aspectPenalty: number; rows: number } | null {
  const {
    origin, n, vertices, count, minAheadMm, maxAheadMm, gapMm, halfFaceMm, unitPose, fixedBodies,
    keepAwayPoints, keepAwayMinMm, judgeAir,
  } = params;
  if (count <= 0) return { points: [], air: null, streetPenalty: 0, aspectPenalty: 0, rows: 0 };
  if (maxAheadMm < minAheadMm) return null;

  const t = { x: -n.y, y: n.x };
  const spanLimitMm = Math.max(...vertices.map((v) => Math.hypot(v.x - origin.x, v.y - origin.y))) + 600;

  const pointValid = (p: Point2D): boolean => {
    if (!isPointInPolygon(p, vertices)) return false;
    if (edgeDistanceMm(p, vertices) < TERMINAL_WALL_CLEARANCE_MM) return false;
    if (!isPackagedUnit(unitPose) && rectangleDistance(p, unitPose) < LAYOUT_UNIT_MARGIN_MM + halfFaceMm) return false;
    if (fixedBodies.some((body) => rectangleDistance(p, body) < TERMINAL_BODY_CLEARANCE_MM + halfFaceMm)) return false;
    if (keepAwayPoints.some((other) => Math.hypot(p.x - other.x, p.y - other.y) < keepAwayMinMm)) return false;
    const ahead = (p.x - origin.x) * n.x + (p.y - origin.y) * n.y;
    return ahead >= minAheadMm - 150;
  };

  const maxRows = Math.min(MAX_LAYOUT_ROWS, count, Math.max(1, Math.floor((maxAheadMm - minAheadMm) / Math.max(gapMm, 1500)) + 1));
  let winner: { points: Point2D[]; air: AirDistribution | null; streetPenalty: number; aspectPenalty: number; rows: number; rankKey: number[] } | null = null;

  for (let rows = 1; rows <= maxRows; rows += 1) {
    const depthVariants: number[][] = [];
    if (rows === 1) {
      const mid = (minAheadMm + maxAheadMm) / 2;
      const third = minAheadMm + (maxAheadMm - minAheadMm) * 0.38;
      depthVariants.push([mid], [third], [minAheadMm + 200]);
    } else {
      // Variant 1: equal cell centres across [minAhead - margin, maxAhead + margin] clamped to [minAhead, maxAhead]
      const band = maxAheadMm - minAheadMm;
      depthVariants.push(
        Array.from({ length: rows }, (_, r) => minAheadMm + ((r + 0.5) * band) / rows),
        Array.from({ length: rows }, (_, r) => minAheadMm + (r * band) / (rows - 1)),
      );
    }

    // Build per-row counts: strongly prefer even counts per row (2, 4, 6...) when count >= 2 * rows so left/right banks mirror cleanly.
    const rowCountVariants: number[][] = [];
    const base = Math.floor(count / rows);
    const rem = count % rows;
    // Standard balanced distribution (extra terminals placed in farther rows where room is widest / trunk narrows)
    rowCountVariants.push(Array.from({ length: rows }, (_, r) => base + (rows - 1 - r < rem ? 1 : 0)));
    if (rem > 0 && base % 2 === 1 && base >= 1 && rows >= 2) {
      // Pair-aligned variant: make as many rows even as possible
      const paired = Array.from({ length: rows }, () => base - 1);
      let leftToPlace = count - paired.reduce((a, b) => a + b, 0);
      for (let r = rows - 1; r >= 0 && leftToPlace > 0; r -= 1) {
        const take = Math.min(2, leftToPlace);
        paired[r]! += take;
        leftToPlace -= take;
      }
      if (paired.every((c) => c >= 1)) rowCountVariants.push(paired);
    }

    for (const depths of depthVariants) {
      if (depths.some((d, i) => i > 0 && d - depths[i - 1]! < gapMm * 0.95)) continue;
      for (const rowCounts of rowCountVariants) {
        const placed: Point2D[] = [];
        let streetViolations = 0;
        let failed = false;
        const rowSpacings: number[] = [];

        for (let r = 0; r < rows; r += 1) {
          const ahead = depths[r]!;
          const rCount = rowCounts[r]!;
          const stretch = rowCrossStretch(origin, n, t, ahead, vertices, LAYOUT_WALL_MARGIN_MM, spanLimitMm);
          if (!stretch) {
            failed = true;
            break;
          }
          const rowPlan = rowStationsWithTrunkStreet(stretch, rCount, gapMm, r % 2 === 0);
          if (!rowPlan) {
            failed = true;
            break;
          }
          if (!rowPlan.streetCleared) streetViolations += 1;
          if (rowPlan.acrossList.length >= 2) {
            const sorted = [...rowPlan.acrossList].sort((a, b) => a - b);
            rowSpacings.push((sorted[sorted.length - 1]! - sorted[0]!) / (sorted.length - 1));
          }
          for (const across of rowPlan.acrossList) {
            const raw = { x: origin.x + n.x * ahead + t.x * across, y: origin.y + n.y * ahead + t.y * across };
            const snapped = snapValidPoint(raw, pointValid, placed, gapMm);
            if (!snapped) {
              failed = true;
              break;
            }
            placed.push(snapped);
          }
          if (failed) break;
        }
        if (failed || placed.length !== count) continue;

        const air = judgeAir ? judgeAir(placed) : null;
        const avgRowGap = rows > 1 ? (depths[rows - 1]! - depths[0]!) / (rows - 1) : maxAheadMm - minAheadMm;
        const avgColGap = rowSpacings.length ? rowSpacings.reduce((a, b) => a + b, 0) / rowSpacings.length : avgRowGap;
        const aspectRatio = avgColGap > 0 && avgRowGap > 0 ? Math.max(avgRowGap / avgColGap, avgColGap / avgRowGap) : 1;
        const aspectPenalty = Math.max(0, aspectRatio - 1.35) * 120;
        const oddRowsPenalty = rowCounts.filter((c) => c % 2 === 1 && count >= 2).length * 90;
        const airBadness = air ? (air.badness / Math.max(1, air.total)) * 1000 : 0;
        const airRatioDiff = air ? Math.abs(Math.log(((air.ratio[0] + air.ratio[1]) / 2) / air.guide.bestRatio)) * 250 : 0;
        const evenBonus = air?.verdict === 'even' ? 0 : 400;

        const rankKey = [
          streetViolations,
          Math.round(evenBonus + airBadness),
          Math.round(oddRowsPenalty + aspectPenalty + airRatioDiff),
          rows,
        ];
        if (!winner || lexSmaller(rankKey, winner.rankKey)) {
          winner = { points: placed, air, streetPenalty: streetViolations * 1500, aspectPenalty: aspectPenalty + oddRowsPenalty, rows, rankKey };
        }
      }
    }
  }

  return winner
    ? { points: winner.points, air: winner.air, streetPenalty: winner.streetPenalty, aspectPenalty: winner.aspectPenalty, rows: winner.rows }
    : null;
}

function lexSmaller(a: readonly number[], b: readonly number[]): boolean {
  for (let i = 0; i < Math.min(a.length, b.length); i += 1) {
    if (a[i] !== b[i]) return a[i]! < b[i]!;
  }
  return a.length < b.length;
}

/** Matches `terminals` to `stations` minimizing total movement distance (greedy shortest-pair + 2-opt swap polish). */
function assignTerminalsToStations(terminals: readonly HvacElement[], stations: readonly Point2D[]): Map<string, Point2D> {
  const n = Math.min(terminals.length, stations.length);
  const centres = terminals.slice(0, n).map(centreOf);
  const pairs: Array<{ ti: number; si: number; d: number }> = [];
  for (let ti = 0; ti < n; ti += 1) {
    for (let si = 0; si < n; si += 1) {
      pairs.push({ ti, si, d: Math.hypot(centres[ti]!.x - stations[si]!.x, centres[ti]!.y - stations[si]!.y) });
    }
  }
  pairs.sort((a, b) => a.d - b.d);
  const assign = new Array<number>(n).fill(-1);
  const used = new Set<number>();
  for (const p of pairs) {
    if (assign[p.ti] !== -1 || used.has(p.si)) continue;
    assign[p.ti] = p.si;
    used.add(p.si);
  }
  // 2-opt uncrossing pass so movement arrows on the plan never cross each other!
  let improved = true;
  for (let pass = 0; pass < 4 && improved; pass += 1) {
    improved = false;
    for (let i = 0; i < n; i += 1) {
      for (let j = i + 1; j < n; j += 1) {
        const si = assign[i]!;
        const sj = assign[j]!;
        const now = Math.hypot(centres[i]!.x - stations[si]!.x, centres[i]!.y - stations[si]!.y)
          + Math.hypot(centres[j]!.x - stations[sj]!.x, centres[j]!.y - stations[sj]!.y);
        const swapped = Math.hypot(centres[i]!.x - stations[sj]!.x, centres[i]!.y - stations[sj]!.y)
          + Math.hypot(centres[j]!.x - stations[si]!.x, centres[j]!.y - stations[si]!.y);
        if (swapped + 1 < now) {
          assign[i] = sj;
          assign[j] = si;
          improved = true;
        }
      }
    }
  }
  const map = new Map<string, Point2D>();
  for (let i = 0; i < n; i += 1) {
    map.set(terminals[i]!.id, stations[assign[i]!]!);
  }
  return map;
}

/** Searches near `(targetS, targetC)` in the collar frame `(n, t)` for a 300 mm-snapped collision-free unit pose. */
function findFittingUnitPose(
  baseUnit: HvacElement,
  turnDeg: 0 | 90 | 180 | 270,
  room: Room,
  obstacles: ReturnType<typeof unitBandObstacles>,
  ductedServices: ReadonlySet<string>,
  refOrigin: Point2D,
  n: Point2D,
  t: Point2D,
  targetS: number,
  targetC: number,
): HvacElement | null {
  const rotation = normDeg((baseUnit.rotation ?? 0) + turnDeg);
  const sShifts = [0, 300, -300, 600, -600, 900, -900, 1200, -1200];
  const cShifts = [0, 300, -300, 600, -600, 1200, -1200, 1800, -1800, 2400, -2400];
  for (const ds of sShifts) {
    for (const dc of cShifts) {
      const s = targetS + ds;
      const c = targetC + dc;
      const centre = {
        x: snapGrid(refOrigin.x + n.x * s + t.x * c),
        y: snapGrid(refOrigin.y + n.y * s + t.y * c),
      };
      const pose: HvacElement = {
        ...baseUnit,
        position: { x: centre.x - baseUnit.width / 2, y: centre.y - baseUnit.depth / 2 },
        rotation,
        properties: turnDeg ? { ...baseUnit.properties, [ORIENTATION_SET_BY]: 'auto-route' } : baseUnit.properties,
      };
      if (unitPoseFits(pose, room, obstacles, ductedServices)) return pose;
    }
  }
  return null;
}

function prepareServiceInventory(params: {
  scene: readonly HvacElement[];
  unit: HvacElement;
  room: Room;
  service: DuctService;
  unlockedOwn: readonly HvacElement[];
  lockedOwn: readonly HvacElement[];
  airflowM3h: number;
  settings: DuctDesignSettings;
  allowAddAndReneck: boolean;
  newId: () => string;
}): {
  unlocked: HvacElement[];
  addedPrototype: HvacElement[];
  neckMm: number | null;
  halfFaceMm: number;
  gapMm: number;
} {
  const { scene, unit, room, service, unlockedOwn, lockedOwn, airflowM3h, settings, allowAddAndReneck, newId } = params;
  const allOwn = [...lockedOwn, ...unlockedOwn];
  if (!allOwn.length) {
    return { unlocked: [], addedPrototype: [], neckMm: null, halfFaceMm: 300, gapMm: 900 };
  }

  const baseHalfFace = Math.max(...allOwn.map((el) => Math.max(el.width, el.depth))) / 2;
  if (!allowAddAndReneck || lockedOwn.length === allOwn.length || !(airflowM3h > 0)) {
    const spec = readDuctTerminalSpec(allOwn[0]!);
    return {
      unlocked: [...unlockedOwn],
      addedPrototype: [],
      neckMm: spec?.neckDiameterMm ?? null,
      halfFaceMm: baseHalfFace,
      gapMm: baseHalfFace * 2 + TERMINAL_BODY_CLEARANCE_MM,
    };
  }

  const shortfall = terminalShortfall(allOwn, service, airflowM3h, settings);
  if (!shortfall) {
    const spec = readDuctTerminalSpec(allOwn[0]!);
    return {
      unlocked: [...unlockedOwn],
      addedPrototype: [],
      neckMm: spec?.neckDiameterMm ?? null,
      halfFaceMm: baseHalfFace,
      gapMm: baseHalfFace * 2 + TERMINAL_BODY_CLEARANCE_MM,
    };
  }

  const choice = shortfall.needed[0]!;
  const kind = readDuctTerminalSpec(unlockedOwn[0] ?? allOwn[0]!)!.kind;
  const definition = catalogueTerminals(kind, service).find(
    (entry) => (entry.defaultProperties!.terminal as { neckDiameterMm: number }).neckDiameterMm === choice.neckMm,
  );
  if (!definition) {
    return {
      unlocked: [...unlockedOwn],
      addedPrototype: [],
      neckMm: null,
      halfFaceMm: baseHalfFace,
      gapMm: baseHalfFace * 2 + TERMINAL_BODY_CLEARANCE_MM,
    };
  }

  const catSpec = definition.defaultProperties!.terminal as Record<string, unknown>;
  const reneckedUnlocked = unlockedOwn.map((el) => {
    const curSpec = readDuctTerminalSpec(el)!;
    if (curSpec.neckDiameterMm >= choice.neckMm) return el;
    const oldTerm = (el.properties.terminal ?? {}) as Record<string, unknown>;
    return {
      ...el,
      modelLabel: definition.modelLabel,
      subtype: definition.subtype,
      width: definition.widthMm,
      depth: definition.depthMm,
      height: definition.heightMm,
      properties: {
        ...el.properties,
        definitionId: definition.id,
        airSystem: { unitId: unit.id },
        terminal: {
          ...catSpec,
          ...(oldTerm.spigotSide !== undefined ? { spigotSide: oldTerm.spigotSide } : {}),
          ...(oldTerm.spigotEntry !== undefined ? { spigotEntry: oldTerm.spigotEntry } : {}),
          ...(oldTerm.designAirflowM3h !== undefined ? { designAirflowM3h: oldTerm.designAirflowM3h } : {}),
        },
      },
    };
  });

  const addCount = Math.max(0, choice.count - allOwn.length);
  const addedPrototype: HvacElement[] = [];
  for (let k = 0; k < addCount; k += 1) {
    const label = nextTerminalTag(
      [...scene, ...addedPrototype],
      readDuctTerminalSpec({ type: definition.type, properties: definition.defaultProperties ?? {} })!,
    );
    addedPrototype.push({
      id: newId(),
      type: definition.type,
      category: definition.equipmentCategory,
      subtype: definition.subtype,
      modelLabel: definition.modelLabel,
      position: { x: 0, y: 0 },
      rotation: 0,
      width: definition.widthMm,
      depth: definition.depthMm,
      height: definition.heightMm,
      elevation: terminalCeilingPlane([...scene]),
      mountType: definition.mountType,
      label,
      roomId: room.id.startsWith('synthetic-room-') ? undefined : room.id,
      supplyZoneRatio: definition.supplyZoneRatio ?? 0.5,
      properties: {
        definitionId: definition.id,
        ...(definition.defaultProperties ?? {}),
        airSystem: { unitId: unit.id },
        ...(settings.defaultCollarEntry === 'top' ? { terminal: { ...catSpec, spigotEntry: 'top' } } : {}),
      },
    } as HvacElement);
  }

  const halfFaceMm = Math.max(baseHalfFace, Math.max(definition.widthMm, definition.depthMm) / 2);
  return {
    unlocked: reneckedUnlocked,
    addedPrototype,
    neckMm: choice.neckMm,
    halfFaceMm,
    gapMm: halfFaceMm * 2 + TERMINAL_BODY_CLEARANCE_MM,
  };
}

/**
 * Synthesizes and ranks technically proper MEP room layout candidates for one
 * air-system unit (`unitId`) inside its room (or assigned multi-unit sub-zone).
 */
export function planUnitRoomLayouts(
  scene: readonly HvacElement[],
  rooms: readonly Room[],
  walls: readonly Wall[],
  unitId: string,
  settings: DuctDesignSettings,
  options: PlanUnitRoomLayoutsOptions = {},
): UnitRoomLayoutCandidate[] {
  const unit = scene.find((el) => el.id === unitId);
  if (!unit || !isAirSystemUnit(unit)) return [];

  const analysis = analyseAirSystems(scene, rooms);
  const system = analysis.byUnit.get(unit.id);
  const defaultTermIds = system
    ? [...system.supply.members, ...system.return.members].map((m) => m.terminal.id)
    : [];
  const terminalIdSet = new Set(options.assignedTerminalIds ?? defaultTermIds);
  const unitTerminals = scene.filter((el) => terminalIdSet.has(el.id) && isDuctTerminalElement(el));
  if (!unitTerminals.length) return [];

  const baseRoom = resolveUnitLayoutRoom(unit, unitTerminals, rooms, walls);
  if (!baseRoom) return [];

  const clippedVertices = options.stripClip ? clipPolygonAxis(baseRoom.vertices, options.stripClip) : baseRoom.vertices;
  const workingRoom: Room = clippedVertices.length >= 3
    ? ({ ...baseRoom, vertices: clippedVertices } as Room)
    : baseRoom;
  if (polygonAreaM2(workingRoom.vertices) < 8) return [];

  const returnThroughCeiling = unit.properties?.returnThroughCeiling === true;
  const supplyTerms = unitTerminals.filter((t) => readDuctTerminalSpec(t)?.service === 'supply');
  const returnTerms = returnThroughCeiling
    ? []
    : unitTerminals.filter((t) => {
        const spec = readDuctTerminalSpec(t);
        return spec?.service === 'return' && !spec.openToVoid;
      });

  const lockedSupply = supplyTerms.filter(isLocked);
  const unlockedSupplyRaw = supplyTerms.filter((t) => !isLocked(t));
  const lockedReturn = returnTerms.filter(isLocked);
  const unlockedReturnRaw = returnTerms.filter((t) => !isLocked(t));
  if (!unlockedSupplyRaw.length && !unlockedReturnRaw.length && isLocked(unit)) return [];

  const airflowM3h = basisAirflowM3h(unit, { airflowM3h: null, fanSpeed: 'hi' }).airflowM3h ?? 0;
  let fallbackCounter = 0;
  const makeId = options.newId ?? (() => `layout-term-${unit.id}-${(fallbackCounter += 1)}`);
  const allowAddAndReneck = options.allowAddAndReneck ?? false;

  const supplyInv = prepareServiceInventory({
    scene,
    unit,
    room: workingRoom,
    service: 'supply',
    unlockedOwn: unlockedSupplyRaw,
    lockedOwn: lockedSupply,
    airflowM3h,
    settings,
    allowAddAndReneck,
    newId: makeId,
  });
  const returnInv = prepareServiceInventory({
    scene,
    unit,
    room: workingRoom,
    service: 'return',
    unlockedOwn: unlockedReturnRaw,
    lockedOwn: lockedReturn,
    airflowM3h,
    settings,
    allowAddAndReneck,
    newId: makeId,
  });

  const nSupplyNeeded = supplyInv.unlocked.length + supplyInv.addedPrototype.length;
  const nReturnNeeded = returnInv.unlocked.length + returnInv.addedPrototype.length;
  const movableIds = new Set([...unlockedSupplyRaw, ...unlockedReturnRaw].map((t) => t.id));
  const fixedBodies = fixedCeilingBodies(scene, unit.id, movableIds);
  const ductWalls = ductWallsFromWalls(walls);
  // Exclude movable terminals and existing ducts of this unit when checking candidate unit poses!
  const sceneForUnitPose = scene.filter((el) => !movableIds.has(el.id) && !(isDuctElement(el) && el.id.includes(unit.id)));
  const unitObstacles = unitBandObstacles(sceneForUnitPose, unit, ductWalls);
  const ductedServices = new Set<string>([
    ...(supplyTerms.length ? ['supply'] : []),
    ...(returnTerms.length ? ['return'] : []),
  ]);

  const loadWm2 = airflowM3h > 0 ? roomLoadWm2(unit, airflowM3h, workingRoom) : null;
  const sampleSupplySpec = supplyInv.unlocked[0]
    ? readDuctTerminalSpec(supplyInv.unlocked[0])
    : supplyInv.addedPrototype[0]
      ? readDuctTerminalSpec(supplyInv.addedPrototype[0])
      : lockedSupply[0]
        ? readDuctTerminalSpec(lockedSupply[0])
        : null;
  const totalSupplyCount = lockedSupply.length + nSupplyNeeded;
  const canJudgeAir = Boolean(
    loadWm2 !== null &&
    sampleSupplySpec &&
    totalSupplyCount > 0 &&
    typicalThrowM(sampleSupplySpec.kind, sampleSupplySpec.neckDiameterMm, airflowM3h / totalSupplyCount) !== null,
  );
  const judgeSupplyAir = canJudgeAir && sampleSupplySpec && loadWm2 !== null
    ? (pts: readonly Point2D[]) =>
        airDistribution(
          [...lockedSupply.map(centreOf), ...pts],
          sampleSupplySpec.kind,
          sampleSupplySpec.neckDiameterMm,
          airflowM3h,
          workingRoom.vertices,
          loadWm2,
        )
    : null;

  const attractors = collectServiceAttractors(scene);
  const canRelocate = (options.canRelocateUnit ?? true) && !isLocked(unit) && !isPackagedUnit(unit);
  const minShortCircuitCenterGapMm = Math.max(2800, settings.returnSupplyMinGapMm + SHORT_CIRCUIT_FACE_BUFFER_MM);

  interface PoseArchetype {
    pose: HvacElement;
    turnDeg: 0 | 90 | 180 | 270;
    label: string;
  }

  const poseArchetypes: PoseArchetype[] = [];
  const seenPoseKeys = new Set<string>();
  const pushPose = (pose: HvacElement, turnDeg: 0 | 90 | 180 | 270, label: string) => {
    const key = `${Math.round(pose.position.x)}:${Math.round(pose.position.y)}:${Math.round(pose.rotation ?? 0)}`;
    if (seenPoseKeys.has(key)) return;
    seenPoseKeys.add(key);
    poseArchetypes.push({ pose, turnDeg, label });
  };

  if (canRelocate) {
    const refOrigin = {
      x: (Math.min(...workingRoom.vertices.map((v) => v.x)) + Math.max(...workingRoom.vertices.map((v) => v.x))) / 2,
      y: (Math.min(...workingRoom.vertices.map((v) => v.y)) + Math.max(...workingRoom.vertices.map((v) => v.y))) / 2,
    };

    for (const turnDeg of [0, 90, 180, 270] as const) {
      const probe: HvacElement = { ...unit, rotation: normDeg((unit.rotation ?? 0) + turnDeg) };
      const ports = resolveUnitAirPorts(probe).filter((p) => !p.vertical);
      const saPort = ports.find((p) => p.kind === 'supply') ?? ports[0];
      if (!saPort) continue;
      const n = saPort.normal;
      const t = { x: -n.y, y: n.x };

      const sVals = workingRoom.vertices.map((v) => (v.x - refOrigin.x) * n.x + (v.y - refOrigin.y) * n.y);
      const cVals = workingRoom.vertices.map((v) => (v.x - refOrigin.x) * t.x + (v.y - refOrigin.y) * t.y);
      const sBack = Math.min(...sVals);
      const sFront = Math.max(...sVals);
      const cMid = (Math.min(...cVals) + Math.max(...cVals)) / 2;
      const spanAlong = sFront - sBack;
      const spanAcross = Math.max(...cVals) - Math.min(...cVals);

      const probeBox = boxOf(footprintOf(probe));
      const unitHalfAlong = (Math.abs(n.x) > 0.5 ? probeBox.maxX - probeBox.minX : probeBox.maxY - probeBox.minY) / 2;

      const hasReturn = lockedReturn.length + nReturnNeeded > 0;
      if (hasReturn) {
        // Minimum room along axis for opposite SA & RA collars + 1 row each:
        if (spanAlong < unitHalfAlong * 2 + MIN_COLLAR_ROW_AHEAD_MM * 2 + LAYOUT_WALL_MARGIN_MM * 2 - 400) continue;

        // Archetype A: End-Band Supply-Forward (return band behind unit ~3.3–4.4 m, supply sweeping the main hall ahead)
        const estReturnPerRow = Math.max(2, Math.floor((spanAcross - 3600) / Math.max(900, returnInv.gapMm)));
        const estReturnRows = Math.ceil((lockedReturn.length + nReturnNeeded) / estReturnPerRow);
        const desiredBackDepth = estReturnRows >= 2
          ? Math.min(spanAlong * 0.42, Math.max(4600, unitHalfAlong + 2000 + returnInv.gapMm + LAYOUT_WALL_MARGIN_MM))
          : Math.min(spanAlong * 0.34, Math.max(3300, unitHalfAlong + PREFERRED_RETURN_AHEAD_MM + LAYOUT_WALL_MARGIN_MM + 400));
        const endPose = findFittingUnitPose(
          unit, turnDeg, workingRoom, unitObstacles, ductedServices,
          refOrigin, n, t, sBack + desiredBackDepth, cMid,
        );
        if (endPose) pushPose(endPose, turnDeg, 'perimeter-service-band');

        // Archetype B: Balanced Zone Split (~42% Return / ~58% Supply) for medium/deep halls
        if (spanAlong >= 8400) {
          const splitPose = findFittingUnitPose(
            unit, turnDeg, workingRoom, unitObstacles, ductedServices,
            refOrigin, n, t, sBack + spanAlong * 0.42, cMid,
          );
          if (splitPose) pushPose(splitPose, turnDeg, 'balanced-split');
        }
      } else {
        // Supply-only (plenum/ceiling return or no return grilles): place unit near back perimeter wall!
        if (spanAlong < unitHalfAlong * 2 + MIN_COLLAR_ROW_AHEAD_MM + UNIT_SERVICE_SPACE_MM + LAYOUT_WALL_MARGIN_MM) continue;
        const backOffset = Math.max(unitHalfAlong + UNIT_SERVICE_SPACE_MM + 600, Math.min(2200, spanAlong * 0.16));
        const perimPose = findFittingUnitPose(
          unit, turnDeg, workingRoom, unitObstacles, ductedServices,
          refOrigin, n, t, sBack + backOffset, cMid,
        );
        if (perimPose) pushPose(perimPose, turnDeg, 'perimeter-supply-forward');
      }
    }
  }

  // Always include current unit position (and in-place turns if unlocked & non-packaged) as fallback poses.
  pushPose(unit, 0, 'in-place');
  if (!isLocked(unit) && !isPackagedUnit(unit) && !canRelocate) {
    for (const turnDeg of [180, 90, 270] as const) {
      const turned: HvacElement = {
        ...unit,
        rotation: normDeg((unit.rotation ?? 0) + turnDeg),
        properties: { ...unit.properties, [ORIENTATION_SET_BY]: 'auto-route' },
      };
      if (unitPoseFits(turned, workingRoom, unitObstacles, ductedServices)) {
        pushPose(turned, turnDeg, `turned-${turnDeg}`);
      }
    }
  }

  const candidates: UnitRoomLayoutCandidate[] = [];

  for (const { pose, turnDeg, label } of poseArchetypes) {
    const ports = resolveUnitAirPorts(pose);
    const saPort: DuctAirPort | undefined = ports.find((p) => p.kind === 'supply');
    const raPort: DuctAirPort | undefined = ports.find((p) => p.kind === 'return');

    // Determine supply & return axes and bands:
    let supplyGrid: ReturnType<typeof synthesizeServiceGrid> = {
      points: [], air: null, streetPenalty: 0, aspectPenalty: 0, rows: 0,
    };
    let returnGrid: ReturnType<typeof synthesizeServiceGrid> = {
      points: [], air: null, streetPenalty: 0, aspectPenalty: 0, rows: 0,
    };

    if (isPackagedUnit(pose) || saPort?.vertical || saPort?.base) {
      // Packaged / vertical-entry unit: partition room along its longer axis into a Supply field (72%) and Return band (28%)!
      const box = bboxOfPoints(workingRoom.vertices);
      const alongX = box.maxX - box.minX >= box.maxY - box.minY;
      const n: Point2D = alongX ? { x: 1, y: 0 } : { x: 0, y: 1 };
      const origin: Point2D = saPort ? { x: saPort.lip.x, y: saPort.lip.y } : centreOf(pose);
      const sVals = workingRoom.vertices.map((v) => (v.x - origin.x) * n.x + (v.y - origin.y) * n.y);
      const sMin = Math.min(...sVals) + LAYOUT_WALL_MARGIN_MM;
      const sMax = Math.max(...sVals) - LAYOUT_WALL_MARGIN_MM;
      const span = sMax - sMin;
      if (span < 2400) continue;

      const hasRet = nReturnNeeded > 0;
      const splitS = hasRet ? sMin + span * 0.26 : sMin;
      if (nSupplyNeeded > 0) {
        const sg = synthesizeServiceGrid({
          origin,
          n,
          vertices: workingRoom.vertices,
          count: nSupplyNeeded,
          minAheadMm: hasRet ? splitS + minShortCircuitCenterGapMm * 0.55 : sMin,
          maxAheadMm: sMax,
          gapMm: supplyInv.gapMm,
          halfFaceMm: supplyInv.halfFaceMm,
          unitPose: pose,
          fixedBodies,
          keepAwayPoints: lockedReturn.map(centreOf),
          keepAwayMinMm: minShortCircuitCenterGapMm,
          judgeAir: judgeSupplyAir,
        });
        if (!sg) continue;
        supplyGrid = sg;
      }
      if (nReturnNeeded > 0) {
        const rg = synthesizeServiceGrid({
          origin,
          n: { x: -n.x, y: -n.y },
          vertices: workingRoom.vertices,
          count: nReturnNeeded,
          minAheadMm: -splitS + minShortCircuitCenterGapMm * 0.45,
          maxAheadMm: -sMin,
          gapMm: returnInv.gapMm,
          halfFaceMm: returnInv.halfFaceMm,
          unitPose: pose,
          fixedBodies,
          keepAwayPoints: [...lockedSupply.map(centreOf), ...supplyGrid.points],
          keepAwayMinMm: minShortCircuitCenterGapMm,
          judgeAir: null,
        });
        if (!rg) continue;
        returnGrid = rg;
      }
    } else {
      // Horizontal ceiling-concealed ducted unit:
      if (nSupplyNeeded > 0) {
        if (!saPort) continue;
        const nS = saPort.normal;
        const originS = { x: saPort.lip.x, y: saPort.lip.y };
        // Ensure locked supply terminals are ahead of SA too!
        if (lockedSupply.some((lt) => (centreOf(lt).x - originS.x) * nS.x + (centreOf(lt).y - originS.y) * nS.y < 1400)) {
          continue;
        }
        const farS = Math.max(...workingRoom.vertices.map((v) => (v.x - originS.x) * nS.x + (v.y - originS.y) * nS.y)) - LAYOUT_WALL_MARGIN_MM;
        const minS = Math.min(PREFERRED_SUPPLY_AHEAD_MM, Math.max(MIN_COLLAR_ROW_AHEAD_MM, farS - 400));
        const sg = synthesizeServiceGrid({
          origin: originS,
          n: nS,
          vertices: workingRoom.vertices,
          count: nSupplyNeeded,
          minAheadMm: minS,
          maxAheadMm: farS,
          gapMm: supplyInv.gapMm,
          halfFaceMm: supplyInv.halfFaceMm,
          unitPose: pose,
          fixedBodies,
          keepAwayPoints: lockedReturn.map(centreOf),
          keepAwayMinMm: minShortCircuitCenterGapMm,
          judgeAir: judgeSupplyAir,
        });
        if (!sg) continue;
        supplyGrid = sg;
      }

      if (nReturnNeeded > 0) {
        if (!raPort || raPort.vertical || raPort.base) continue;
        const nR = raPort.normal;
        const originR = { x: raPort.lip.x, y: raPort.lip.y };
        if (lockedReturn.some((lt) => (centreOf(lt).x - originR.x) * nR.x + (centreOf(lt).y - originR.y) * nR.y < 1400)) {
          continue;
        }
        const farR = Math.max(...workingRoom.vertices.map((v) => (v.x - originR.x) * nR.x + (v.y - originR.y) * nR.y)) - LAYOUT_WALL_MARGIN_MM;
        const minR = Math.min(PREFERRED_RETURN_AHEAD_MM, Math.max(1550, farR - 300));
        const rg = synthesizeServiceGrid({
          origin: originR,
          n: nR,
          vertices: workingRoom.vertices,
          count: nReturnNeeded,
          minAheadMm: minR,
          maxAheadMm: farR,
          gapMm: returnInv.gapMm,
          halfFaceMm: returnInv.halfFaceMm,
          unitPose: pose,
          fixedBodies,
          keepAwayPoints: [...lockedSupply.map(centreOf), ...supplyGrid.points],
          keepAwayMinMm: minShortCircuitCenterGapMm,
          judgeAir: null,
        });
        if (!rg) continue;
        returnGrid = rg;
      }
    }

    // Partition synthesized stations between existing unlocked terminals (nearest-first + 2-opt) and newly added prototypes:
    const supplyExistingStations = supplyGrid.points.slice(0, supplyInv.unlocked.length);
    const supplyAddedStations = supplyGrid.points.slice(supplyInv.unlocked.length);
    const returnExistingStations = returnGrid.points.slice(0, returnInv.unlocked.length);
    const returnAddedStations = returnGrid.points.slice(returnInv.unlocked.length);

    // When `addedPrototype` exists, pick the stations nearest existing terminals for `unlocked` and leave the rest for `added`!
    const splitExistingAndAdded = (
      existing: readonly HvacElement[],
      addedProto: readonly HvacElement[],
      allStations: readonly Point2D[],
    ): { moveMap: Map<string, Point2D>; added: HvacElement[] } => {
      if (!addedProto.length) {
        return { moveMap: assignTerminalsToStations(existing, allStations), added: [] };
      }
      const existingCentres = existing.map(centreOf);
      const rankedIndices = allStations
        .map((pt, idx) => ({
          idx,
          near: existingCentres.length
            ? Math.min(...existingCentres.map((c) => Math.hypot(c.x - pt.x, c.y - pt.y)))
            : idx,
        }))
        .sort((a, b) => a.near - b.near);
      const chosenForExisting = rankedIndices.slice(0, existing.length).map((e) => allStations[e.idx]!);
      const chosenSet = new Set(rankedIndices.slice(0, existing.length).map((e) => e.idx));
      const freeForAdded = allStations.filter((_, idx) => !chosenSet.has(idx));
      const moveMap = assignTerminalsToStations(existing, chosenForExisting);
      const added = addedProto.slice(0, freeForAdded.length).map((proto, idx) => {
        const pt = freeForAdded[idx]!;
        return {
          ...proto,
          position: { x: pt.x - proto.width / 2, y: pt.y - proto.depth / 2 },
        };
      });
      return { moveMap, added };
    };

    void supplyExistingStations;
    void supplyAddedStations;
    void returnExistingStations;
    void returnAddedStations;

    const supSplit = splitExistingAndAdded(supplyInv.unlocked, supplyInv.addedPrototype, supplyGrid.points);
    const retSplit = splitExistingAndAdded(returnInv.unlocked, returnInv.addedPrototype, returnGrid.points);

    const terminalPlaces = new Map<string, Point2D>([...supSplit.moveMap, ...retSplit.moveMap]);
    const terminalUpdates: HvacElement[] = [...supplyInv.unlocked, ...returnInv.unlocked].map((el) => {
      const target = terminalPlaces.get(el.id) ?? centreOf(el);
      const curOwner = (el.properties?.airSystem as { unitId?: unknown } | undefined)?.unitId;
      return {
        ...el,
        position: { x: target.x - el.width / 2, y: target.y - el.depth / 2 },
        properties: curOwner === unit.id ? el.properties : { ...el.properties, airSystem: { unitId: unit.id } },
      };
    });
    const addedTerminals = [...supSplit.added, ...retSplit.added];

    // Engineering score (lower is better):
    const poseCentre = centreOf(pose);
    const unitDistMm = Math.hypot(poseCentre.x - centreOf(unit).x, poseCentre.y - centreOf(unit).y);
    const unitMoved = unitDistMm > 5;
    const serviceDistMm = attractors.length
      ? Math.min(...attractors.map((a) => Math.hypot(a.x - poseCentre.x, a.y - poseCentre.y)))
      : 0;

    // Prefer blowing supply along the room's longer dimension on oblong halls
    const rBox = bboxOfPoints(workingRoom.vertices);
    const roomAspect = Math.max(rBox.maxX - rBox.minX, rBox.maxY - rBox.minY) / Math.max(1, Math.min(rBox.maxX - rBox.minX, rBox.maxY - rBox.minY));
    const blowsAlongLongAxis = saPort
      ? (rBox.maxX - rBox.minX >= rBox.maxY - rBox.minY ? Math.abs(saPort.normal.x) > 0.5 : Math.abs(saPort.normal.y) > 0.5)
      : true;
    const axisPenalty = roomAspect >= 1.25 && !blowsAlongLongAxis ? 650 : 0;

    const airPenalty = supplyGrid.air
      ? (supplyGrid.air.verdict === 'even' ? 0 : 900) + (supplyGrid.air.badness / Math.max(1, supplyGrid.air.total)) * 1200
      : 0;
    const streetPenalty = supplyGrid.streetPenalty + returnGrid.streetPenalty;
    const aspectPenalty = supplyGrid.aspectPenalty + returnGrid.aspectPenalty;
    // Gentle tie-breakers: proximity to outdoor unit / drain riser (0.04 weight) + minimal movement (0.015 weight)
    const score = streetPenalty + airPenalty + axisPenalty + aspectPenalty + serviceDistMm * 0.04 + unitDistMm * 0.015;

    candidates.push({
      unitId: unit.id,
      unitPose: pose,
      unitMoved,
      unitTurnedDeg: turnDeg,
      terminalPlaces,
      terminalUpdates,
      addedTerminals,
      supplyNeckMm: supplyInv.neckMm,
      returnNeckMm: returnInv.neckMm,
      air: supplyGrid.air,
      score,
      archetypeLabel: label,
    });
  }

  candidates.sort((a, b) => a.score - b.score);
  return candidates.slice(0, options.maxCandidates ?? 5);
}

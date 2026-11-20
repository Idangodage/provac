/**
 * Where an air terminal may sit in the ceiling, by the rules a designer keeps and the terminal proposal
 * (ductUnitAdvice.ts) and Put it right's moves (putRight/putRightMoves.ts) both follow: inside its room, clear of the
 * walls, the unit, other bodies in the ceiling plane, the service's other terminals and (where the room allows) the
 * other service's; at least 1.5 m ahead of its service's collar (a duct leaves a collar forwards).
 */
import type { HvacElement, Point2D, Room } from '../../../../types';
import { isPointInPolygon } from '../../../../utils/geometry';
import { isCondensateGully, isCondensatePipe } from '../condensate/condensateTypes';

import { edgeDistanceMm, polygonAreaM2 } from './ductAirDistribution';
import { resolveUnitAirPorts } from './ductAirPorts';
import { readDuctTerminalSpec } from './ductTerminals';
import { isDuctElement, type DuctService } from './ductTypes';

/** Clear distances kept (mm, practice): from walls, the unit, other bodies, and the other service. */
export const TERMINAL_WALL_CLEARANCE_MM = 800;
export const TERMINAL_UNIT_CLEARANCE_MM = 900;
export const TERMINAL_BODY_CLEARANCE_MM = 300;
export const TERMINAL_OTHER_SERVICE_MM = 1500;
/** How far ahead of its service's collar a terminal goes at least (mm). */
export const TERMINAL_AHEAD_OF_COLLAR_MM = 1500;
/** The step of candidate positions (a ceiling-tile module, mm). */
export const TERMINAL_GRID_STEP_MM = 300;

export const centreOf = (element: Pick<HvacElement, 'position' | 'width' | 'depth'>): Point2D => ({
  x: element.position.x + element.width / 2, y: element.position.y + element.depth / 2,
});

/** How far `point` is outside the element's plan box (0 inside it). */
export function rectangleDistance(point: Point2D, element: Pick<HvacElement, 'position' | 'width' | 'depth'>): number {
  const dx = Math.max(element.position.x - point.x, 0, point.x - (element.position.x + element.width));
  const dy = Math.max(element.position.y - point.y, 0, point.y - (element.position.y + element.depth));
  return Math.hypot(dx, dy);
}

/** The room holding `point` (null: none). */
export function roomAt(rooms: readonly Room[], point: Point2D): Room | null {
  return rooms.find((room) => room.vertices.length >= 3 && isPointInPolygon(point, room.vertices)) ?? null;
}

/** The cooling load a unit puts into its room (W/m²): its capacity, else its airflow at a 10 K difference. */
export function roomLoadWm2(unit: HvacElement, airflowM3h: number, room: Room): number | null {
  const area = polygonAreaM2(room.vertices);
  if (!(area > 0)) return null;
  const capacityKw = unit.properties.capacityKw;
  const watts = typeof capacityKw === 'number' && capacityKw > 0 ? capacityKw * 1000 : (airflowM3h * 1.2 * 1006 * 10) / 3600;
  return watts / area;
}

/** The rules for one service's terminals of one unit. */
export interface TerminalSpotRules {
  /** The unit's room (null: it stands in none). */
  room: Room | null;
  /** Inside `room` (the unit's by default), clear of its walls, the unit and the other bodies in the ceiling plane. */
  fits(point: Point2D, room?: Room | null): boolean;
  /** Far enough ahead of the service's collar (true where the unit has no such collar). */
  ahead(point: Point2D): boolean;
  /** How far ahead of the collar, and across its axis (mm; null: no collar). */
  collarFrame(point: Point2D): { ahead: number; across: number } | null;
  /** Clear of the other service's terminals. */
  clearOfOtherService(point: Point2D): boolean;
  /** The centre-to-centre gap kept between the service's terminals. */
  gapMm: number;
}

/**
 * The rules for terminals of `service` with a face of half-size `halfFaceMm` on `unit`; `own`: the terminals the rules
 * leave out of the bodies (the unit's own, laid out together).
 */
export function terminalSpotRules(scene: readonly HvacElement[], rooms: readonly Room[], unit: HvacElement, service: DuctService,
  halfFaceMm: number, own: ReadonlySet<string>): TerminalSpotRules {
  const room = roomAt(rooms, centreOf(unit));
  // Bodies in the ceiling plane: units and terminals (pipes, kits, drains and ducts run in the void above it).
  const others = scene.filter((element) => element.id !== unit.id && !own.has(element.id) && element.width > 0 && element.depth > 0
    && element.type !== 'refrigerant-pipe' && element.type !== 'refrigerant-branch-kit' && !isDuctElement(element)
    && !isCondensatePipe(element) && !isCondensateGully(element));
  const otherService = scene.filter((element) => readDuctTerminalSpec(element) && readDuctTerminalSpec(element)!.service !== service).map(centreOf);
  const collar = resolveUnitAirPorts(unit).find((port) => port.kind === service && !port.vertical);
  const collarFrame = (point: Point2D) => (collar ? {
    ahead: (point.x - collar.lip.x) * collar.normal.x + (point.y - collar.lip.y) * collar.normal.y,
    across: -(point.x - collar.lip.x) * collar.normal.y + (point.y - collar.lip.y) * collar.normal.x,
  } : null);
  return {
    room,
    fits: (point, within = room) => Boolean(within) && isPointInPolygon(point, within!.vertices)
      && edgeDistanceMm(point, within!.vertices) >= TERMINAL_WALL_CLEARANCE_MM
      && rectangleDistance(point, unit) >= TERMINAL_UNIT_CLEARANCE_MM + halfFaceMm
      && others.every((element) => rectangleDistance(point, element) >= TERMINAL_BODY_CLEARANCE_MM + halfFaceMm),
    ahead: (point) => !collar || collarFrame(point)!.ahead >= TERMINAL_AHEAD_OF_COLLAR_MM,
    collarFrame,
    clearOfOtherService: (point) => otherService.every((centre) => Math.hypot(point.x - centre.x, point.y - centre.y) >= TERMINAL_OTHER_SERVICE_MM),
    gapMm: halfFaceMm * 2 + TERMINAL_BODY_CLEARANCE_MM,
  };
}

/**
 * Where an indoor unit may stand (Put it right's unit moves): its footprint, as turned, inside its room and clear of
 * the walls by its service space; the straight its collars need ahead of them inside the room; clear of other units,
 * terminals, ducts and walls in its height band (as a turned unit's body is checked: planDuctedUnitTurns).
 */
import type { HvacElement, Point2D, Room } from '../../../../types';
import { isPointInPolygon } from '../../../../utils/geometry';
import { edgeDistanceMm } from '../duct/ductAirDistribution';
import { resolveUnitAirPorts } from '../duct/ductAirPorts';
import type { DuctWall } from '../duct/ductBuilding';
import { boxOf, footprintOf, planObstacles, type PlanObstacle } from '../duct/ductCollarReroute';

/** The service space kept round a unit's body from the walls (mm): filters, panels and hangers reached from below. */
export const UNIT_SERVICE_SPACE_MM = 600;
/** Clear between its body and any other body in its height band (mm). */
export const UNIT_BODY_CLEARANCE_MM = 300;
/** The straight a duct needs ahead of a collar before it turns, inside the room (mm). */
export const UNIT_COLLAR_LEAD_MM = 1500;

type Box = { minX: number; minY: number; maxX: number; maxY: number };
const overlaps = (a: Box, b: Box) => a.minX < b.maxX && b.minX < a.maxX && a.minY < b.maxY && b.minY < a.maxY;

/** An obstacle's plan box. */
export function obstacleBox(obstacle: PlanObstacle): Box {
  return obstacle.shape.kind === 'leg' ? boxOf([obstacle.shape.a, obstacle.shape.b], obstacle.shape.halfWidthMm) : boxOf(obstacle.shape.corners);
}

/** What stands in the unit's height band (its own body left out), for the checks of many poses. */
export function unitBandObstacles(scene: readonly HvacElement[], unit: HvacElement, walls: readonly DuctWall[]): Box[] {
  const bottom = unit.elevation;
  const top = unit.elevation + unit.height;
  return planObstacles(scene, new Set([unit.id]), walls).filter((obstacle) => obstacle.zMin < top && obstacle.zMax > bottom).map(obstacleBox);
}

/**
 * Whether `pose` (the unit moved and turned) stands where a unit may (see above); `obstacles` from unitBandObstacles;
 * `ducted`: the services whose collars carry ducts (a collar with none needs no straight).
 */
export function unitPoseFits(pose: HvacElement, room: Room, obstacles: readonly Box[], ducted: ReadonlySet<string>): boolean {
  const corners = footprintOf(pose);
  const edges = corners.map((corner, index) => {
    const next = corners[(index + 1) % corners.length]!;
    return { x: (corner.x + next.x) / 2, y: (corner.y + next.y) / 2 };
  });
  if (![...corners, ...edges].every((point) => isPointInPolygon(point, room.vertices) && edgeDistanceMm(point, room.vertices) >= UNIT_SERVICE_SPACE_MM)) return false;
  for (const port of resolveUnitAirPorts(pose)) {
    if (port.vertical || !ducted.has(port.kind)) continue;
    const lead: Point2D = { x: port.lip.x + port.normal.x * UNIT_COLLAR_LEAD_MM, y: port.lip.y + port.normal.y * UNIT_COLLAR_LEAD_MM };
    if (!isPointInPolygon(lead, room.vertices)) return false;
  }
  const body = boxOf(corners, UNIT_BODY_CLEARANCE_MM);
  return obstacles.every((box) => !overlaps(body, box));
}

/** How far the unit's body is from what stands round it in its band (mm; capped at `cap`). */
export function unitPoseClearance(pose: HvacElement, obstacles: readonly Box[], cap: number): number {
  const body = boxOf(footprintOf(pose));
  let least = cap;
  for (const box of obstacles) {
    const dx = Math.max(box.minX - body.maxX, body.minX - box.maxX, 0);
    const dy = Math.max(box.minY - body.maxY, body.minY - box.maxY, 0);
    least = Math.min(least, Math.hypot(dx, dy));
  }
  return least;
}

/**
 * The refrigerant lines and drains as strips a label keeps off where it can (a duct size tag over a pipe is crossed
 * out by it): each straight of a run, as wide as its tube with room round it, never thinner than a few screen pixels.
 * Model millimetres.
 */
import type { HvacElement, Point2D } from '../../../../types';
import { routePoints } from '../checks/designCheckMarkers';
import { isCondensatePipe } from '../condensate/condensateTypes';
import { polygonObstacle, type TagObstacle } from '../duct/ductTagLayout';
import { isRefrigerantPipeElementType } from '../refrigerantPipePairModel';

/** Half a strip's width (mm): a line's tube with its insulation and a little room (a pair's two tubes and the gap). */
const LINE_HALF_WIDTH_MM = 45;
const PAIR_HALF_WIDTH_MM = 90;
/** Never thinner on screen than this either side of the line (px). */
const MIN_HALF_WIDTH_PX = 4;

export function serviceLineObstacles(elements: readonly HvacElement[], k: number, options: { drains?: boolean } = {}): TagObstacle[] {
  const minimum = MIN_HALF_WIDTH_PX / Math.max(k, 1e-6);
  const drains = options.drains ?? true;
  const out: TagObstacle[] = [];
  for (const element of elements) {
    const pair = element.type === 'refrigerant-pipe-pair';
    if (!isRefrigerantPipeElementType(element.type) && !(drains && isCondensatePipe(element))) continue;
    const half = Math.max(pair ? PAIR_HALF_WIDTH_MM : LINE_HALF_WIDTH_MM, minimum);
    const points = routePoints(element);
    for (let index = 1; index < points.length; index += 1) {
      const a = points[index - 1]!;
      const b = points[index]!;
      const length = Math.hypot(b.x - a.x, b.y - a.y);
      if (length < 1) continue;
      const n: Point2D = { x: (-(b.y - a.y) / length) * half, y: ((b.x - a.x) / length) * half };
      out.push(polygonObstacle([
        { x: a.x + n.x, y: a.y + n.y }, { x: b.x + n.x, y: b.y + n.y }, { x: b.x - n.x, y: b.y - n.y }, { x: a.x - n.x, y: a.y - n.y },
      ], element.id));
    }
  }
  return out;
}

/**
 * Tests: how a design's ducts are shaped in plan (docs/hvac-duct-shape.md). Each run's path seen from above, its
 * points that turn: a turn of 90° (±2°), a sideways step (two turns either way within 2.5 m, square or at an angle),
 * and a U-turn (two turns the same way that make 180°: the duct going past and coming back).
 */
import type { DuctRunSpec } from '../duct/ductTypes';

export interface RouteShapeStats {
  squareTurns: number;
  squareSteps: number;
  angledSteps: number;
  uTurns: number;
}

/** A step is two turns either way this close together (mm). */
const STEP_LEG_MM = 2500;

function planPoints(spec: Pick<DuctRunSpec, 'path'>): Array<{ x: number; y: number }> {
  const points: Array<{ x: number; y: number }> = [];
  for (const point of spec.path) {
    const last = points[points.length - 1];
    if (last && Math.abs(last.x - point.x) < 1 && Math.abs(last.y - point.y) < 1) continue;
    // A point on the straight line through the two before it is no turn.
    if (points.length >= 2) {
      const a = points[points.length - 2]!;
      const b = points[points.length - 1]!;
      const cross = (b.x - a.x) * (point.y - b.y) - (b.y - a.y) * (point.x - b.x);
      if (Math.abs(cross) < 1e-6 * Math.max(1, Math.hypot(b.x - a.x, b.y - a.y) * Math.hypot(point.x - b.x, point.y - b.y))) {
        points[points.length - 1] = { x: point.x, y: point.y };
        continue;
      }
    }
    points.push({ x: point.x, y: point.y });
  }
  return points;
}

export function routeShapeStats(specs: ReadonlyArray<Pick<DuctRunSpec, 'path'>>): RouteShapeStats {
  const stats: RouteShapeStats = { squareTurns: 0, squareSteps: 0, angledSteps: 0, uTurns: 0 };
  for (const spec of specs) {
    const points = planPoints(spec);
    const turns: Array<{ deg: number; nextMm: number }> = [];
    for (let i = 1; i + 1 < points.length; i += 1) {
      const [a, b, c] = [points[i - 1]!, points[i]!, points[i + 1]!];
      const turn = Math.atan2(c.y - b.y, c.x - b.x) - Math.atan2(b.y - a.y, b.x - a.x);
      const deg = (((turn + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI) * 180 / Math.PI;
      turns.push({ deg, nextMm: Math.hypot(c.x - b.x, c.y - b.y) });
    }
    stats.squareTurns += turns.filter((turn) => Math.abs(Math.abs(turn.deg) - 90) < 2).length;
    for (let i = 0; i + 1 < turns.length; i += 1) {
      const [first, second] = [turns[i]!, turns[i + 1]!];
      if (Math.abs(first.deg + second.deg) < 2 && first.nextMm < STEP_LEG_MM) {
        if (Math.abs(Math.abs(first.deg) - 90) < 2) stats.squareSteps += 1;
        else stats.angledSteps += 1;
      }
      if (Math.abs(Math.abs(first.deg + second.deg) - 180) < 2) stats.uTurns += 1;
    }
  }
  return stats;
}

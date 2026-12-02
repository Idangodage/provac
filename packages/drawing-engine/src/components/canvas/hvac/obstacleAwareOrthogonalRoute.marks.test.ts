import { describe, expect, it } from 'vitest';

import { findObstacleAwareOrthogonalRoute, type ObstacleAwareOrthogonalRouteOptions } from './obstacleAwareOrthogonalRoute';

/** A seeded generator (mulberry32): the same scenes on every run. */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const DIRECTIONS = [{ x: 1, y: 0 }, { x: 0, y: 1 }, { x: -1, y: 0 }, { x: 0, y: -1 }];

/**
 * Random scenes as Auto route asks them, and the awkward ones: coordinates on a 100 mm grid, on whole millimetres,
 * a hair off the grid (lines closer than the search's tolerance), anywhere; obstacles of no width, a hair wide, small
 * and large; approaches with and without directions, straights, bend radii, clearances, a route filter, small grid
 * and search limits, and the large-grid search.
 */
function scenes(count: number, seed: number): ObstacleAwareOrthogonalRouteOptions[] {
  const random = seeded(seed);
  const pick = <T,>(list: readonly T[]): T => list[Math.floor(random() * list.length)]!;
  const coord = (span: number) => {
    const mode = random();
    if (mode < 0.4) return Math.round((random() * span) / 100) * 100;
    if (mode < 0.7) return Math.round(random() * span);
    if (mode < 0.8) return Math.round((random() * span) / 100) * 100 + pick([1e-7, -1e-7, 5e-7, 2e-6]);
    return random() * span;
  };
  return Array.from({ length: count }, () => {
    const span = pick([3000, 8000, 20000]);
    const obstacles = Array.from({ length: Math.floor(random() * 45) }, () => {
      const x = coord(span);
      const y = coord(span);
      return { minX: x, minY: y, maxX: x + pick([0, 1e-7, 50, 200, 600, 1500, random() * 2000]), maxY: y + pick([0, 1e-7, 50, 200, 600, 1500, random() * 2000]) };
    });
    return {
      start: { x: coord(span), y: coord(span) },
      end: { x: coord(span), y: coord(span) },
      ...(random() < 0.8 ? { startDirection: pick(DIRECTIONS) } : {}),
      endDirection: pick(DIRECTIONS),
      ...(random() < 0.2 ? { incomingDirection: pick(DIRECTIONS) } : {}),
      startStraightMm: pick([0, 50, 150, 300]),
      endStraightMm: pick([0, 150, 700]),
      bendRadiusMm: pick([0, 0, 75, 150, 300, 450]),
      clearanceMm: pick([0, 0, 25, 50]),
      bendPenaltyMm: pick([500, 1000, 1500]),
      obstacles,
      ...(random() < 0.15 ? { acceptRoute: (points: readonly { x: number; y: number }[]) => (points.length + Math.round(points[1]?.x ?? 0)) % 3 !== 0 } : {}),
      ...(random() < 0.1 ? { maxGridNodes: pick([400, 1600, 6400]), maxExpandedStates: pick([500, 4000, 12000]) } : {}),
      ...(random() < 0.1 ? { largeGrid: { maxGridNodes: pick([2000, 40000]), maxExpandedStates: pick([2000, 20000]) }, maxGridNodes: 200 } : {}),
    };
  });
}

describe('obstacle-aware route search: the grid read from its marks', () => {
  it('finds exactly the route it finds asking every obstacle at every step (points, length, bends, objective)', () => {
    const differences: string[] = [];
    let found = 0;
    for (const [index, options] of scenes(1000, 20261201).entries()) {
      const marked = findObstacleAwareOrthogonalRoute(options);
      const asked = findObstacleAwareOrthogonalRoute({ ...options, checkEverySegment: true });
      if (asked) found += 1;
      if (JSON.stringify(marked) !== JSON.stringify(asked) && differences.length < 5) differences.push(`scene ${index}: ${JSON.stringify(marked)} vs ${JSON.stringify(asked)}`);
    }
    expect(differences).toEqual([]);
    // (The scenes are not all impossible: about half of them have a route.)
    expect(found).toBeGreaterThan(500);
  }, 180_000);

  it('a detour round staggered walls, the grid searched through many lines: the same route either way', () => {
    // Walls across the straight way, open at alternate ends and far too long to go round: the simple routes are
    // blocked, and the search weaves through the gaps.
    const obstacles = Array.from({ length: 12 }, (_, index) => ({
      minX: 1000 + index * 1000, maxX: 1000 + index * 1000 + 100,
      minY: index % 2 ? -100_000 : -1500, maxY: index % 2 ? 1500 : 100_000,
    }));
    const options: ObstacleAwareOrthogonalRouteOptions = {
      start: { x: 0, y: 0 }, end: { x: 14000, y: 0 }, startDirection: { x: 1, y: 0 }, endDirection: { x: -1, y: 0 },
      startStraightMm: 100, endStraightMm: 100, bendRadiusMm: 0, clearanceMm: 0, bendPenaltyMm: 200, obstacles,
    };
    const marked = findObstacleAwareOrthogonalRoute(options);
    expect(marked).not.toBeNull();
    // (It weaves through every gap: far more bends than any of the simple candidates has.)
    expect(marked!.bends).toBeGreaterThan(12);
    expect(marked).toEqual(findObstacleAwareOrthogonalRoute({ ...options, checkEverySegment: true }));
  });
});

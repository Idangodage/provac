import { describe, expect, it } from 'vitest';

import { formedOffsetAt, leastFormedOffsetRunMm, planFormedOffset } from './formedOffset';

describe('an offset in soft copper: two formed bends', () => {
  it('the pure S is the shortest: its run is the square root of h(4R - h)', () => {
    // 42 mm at a 64 mm radius takes 95 mm, tangent point to tangent point.
    const least = leastFormedOffsetRunMm(42, 64);
    const offset = formedOffsetAt(42, 64, least);
    expect(offset.totalRunMm).toBeCloseTo(Math.sqrt(42 * (4 * 64 - 42)), 6);
    expect(offset.totalRunMm).toBeCloseTo(94.8, 1);
    // The two arcs meet: the sloping leg is all bend.
    expect(Math.hypot(offset.runMm, offset.heightMm)).toBeCloseTo(2 * offset.tangentMm, 6);
    expect(Math.cos(offset.angleDeg * Math.PI / 180)).toBeCloseTo(1 - 42 / (2 * 64), 9);
    expect(offset.developedLengthMm).toBeCloseTo(2 * 64 * offset.angleDeg * Math.PI / 180, 6);
  });

  it('from twice the radius up it may be a plumb step: quarter turns, a straight between', () => {
    expect(leastFormedOffsetRunMm(128, 64)).toBe(0);
    expect(leastFormedOffsetRunMm(300, 64)).toBe(0);
    const plumb = formedOffsetAt(300, 64, 0);
    expect(plumb.angleDeg).toBeCloseTo(90, 9);
    expect(plumb.tangentMm).toBeCloseTo(64, 9);
    expect(plumb.totalRunMm).toBeCloseTo(128, 9);
    expect(plumb.developedLengthMm).toBeCloseTo(Math.PI * 64 + (300 - 128), 6);
  });

  it('the height made is the height asked: 2R(1 - cos) + L sin, the run 2R sin + L cos', () => {
    for (const [h, R, d] of [[48, 60, 48], [137, 60, 137], [20, 38, 60], [200, 64, 20]] as const) {
      const offset = formedOffsetAt(h, R, d);
      const angle = offset.angleDeg * Math.PI / 180;
      const straight = Math.hypot(d, h) - 2 * offset.tangentMm;
      expect(straight).toBeGreaterThanOrEqual(-1e-9);
      expect(2 * R * (1 - Math.cos(angle)) + straight * Math.sin(angle)).toBeCloseTo(h, 6);
      expect(2 * R * Math.sin(angle) + straight * Math.cos(angle)).toBeCloseTo(offset.totalRunMm, 6);
    }
  });

  it('is made at 45 degrees where the straight has room, steeper where it has not, never tighter than the radius', () => {
    const roomy = planFormedOffset(48, 60)!;
    expect(roomy.angleDeg).toBeCloseTo(45, 6);
    expect(roomy.runMm).toBeCloseTo(48, 6);
    // 97 mm of straight: the 45 degree set takes 97.7, so a little steeper.
    const tight = planFormedOffset(48, 60, { availableRunMm: 97 })!;
    expect(tight.angleDeg).toBeGreaterThan(45);
    expect(tight.totalRunMm).toBeLessThanOrEqual(97 + 1e-6);
    expect(tight.runMm).toBeGreaterThanOrEqual(leastFormedOffsetRunMm(48, 60) - 1e-9);
    // Less than the pure S takes: none.
    expect(planFormedOffset(48, 60, { availableRunMm: 90 })).toBeNull();
    // A small offset at a large radius cannot be as steep as 45 degrees: the least run governs.
    const shallow = planFormedOffset(10, 100)!;
    expect(shallow.runMm).toBeCloseTo(leastFormedOffsetRunMm(10, 100), 9);
    expect(shallow.angleDeg).toBeLessThan(45);
    expect(planFormedOffset(0, 60)).toBeNull();
  });
});

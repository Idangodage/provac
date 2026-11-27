// A duct stepping sideways is made with an angled offset (45°, else 60° or 30°: the user's choice, 11 Nov 2026).
import { describe, expect, it } from 'vitest';

import { offsetCandidates, OFFSET_MIN_LEG_MM, withAngledOffsets } from './ductAngledOffsets';
import { roundLeg, type DuctRunSpec } from './ductTypes';

const run = (points: Array<[number, number, number?]>): DuctRunSpec => ({
  version: 1, service: 'supply', construction: 'gi-bare', insulationThicknessMm: 0, pressureClassPa: null, jointSystem: null,
  path: points.map(([x, y, z]) => ({ x, y, z: z ?? 2500 })), legs: points.slice(1).map(() => roundLeg(250)),
  start: { kind: 'open' }, end: { kind: 'end-cap' }, nodeOverrides: {}, locked: false,
});
const angleOf = (spec: DuctRunSpec, leg: number) => {
  const a = spec.path[leg]!;
  const b = spec.path[leg + 1]!;
  return Math.round((Math.atan2(Math.abs(b.y - a.y), Math.abs(b.x - a.x)) * 180) / Math.PI);
};

describe('a sideways step made at an angle', () => {
  // East 3 m, a 600 mm step north, east 3 m on.
  const step = run([[0, 0], [3000, 0], [3000, -600], [6000, -600]]);

  it('at 45°: the step\'s corners slide 300 mm back and on, the legs keep their sections, the path its points', () => {
    const { spec, made } = withAngledOffsets(step, () => true);
    expect(made).toEqual([{ legIndex: 1, angleDeg: 45 }]);
    expect(spec.path.map((point) => [point.x, point.y])).toEqual([[0, 0], [2700, 0], [3300, -600], [6000, -600]]);
    expect(angleOf(spec, 1)).toBe(45);
    expect(spec.legs).toEqual(step.legs);
    // Shorter: 6,600 mm of duct before, 2,700 + 849 + 2,700 after.
    const length = (s: DuctRunSpec) => s.path.slice(1).reduce((sum, point, i) => sum + Math.hypot(point.x - s.path[i]!.x, point.y - s.path[i]!.y), 0);
    expect(Math.round(length(step))).toBe(6600);
    expect(Math.round(length(spec))).toBe(6249);
  });

  it('where 45° does not fit (rejected, or the legs too short), 60° then 30°, in that order', () => {
    expect(offsetCandidates(step)[0]!.map((candidate) => candidate.angleDeg)).toEqual([45, 60, 30]);
    const { made } = withAngledOffsets(step, (candidate) => candidate.angleDeg !== 45);
    expect(made).toEqual([{ legIndex: 1, angleDeg: 60 }]);
    // Legs of 600 mm leave room for 60° only (its run-on 346 mm; 45° needs 600, 30° 1,039).
    const short = run([[0, 0], [600, 0], [600, -600], [1200, -600]]);
    expect(offsetCandidates(short)[0]!.map((candidate) => candidate.angleDeg)).toEqual([60]);
    expect(OFFSET_MIN_LEG_MM).toBe(300);
  });

  it('nothing made where nothing is accepted, where a leg carries a take-off, or across a riser', () => {
    expect(withAngledOffsets(step, () => false).made).toEqual([]);
    expect(withAngledOffsets(step, () => true, { avoidLegs: new Set([2]) }).made).toEqual([]);
    const riser = run([[0, 0, 2500], [3000, 0, 2500], [3000, -600, 2700], [6000, -600, 2700]]);
    expect(offsetCandidates(riser)).toEqual([]);
  });

  it('a runout is not a leg of a step: the step before it may be, the runout itself stays', () => {
    const end = { kind: 'terminal' as const, terminalId: 'sd', portId: 'spigot', flex: true };
    // East, a step north, east on, then the runout (its chord across to the spigot).
    const onFlex = { ...run([[0, 0], [3000, 0], [3000, -600], [6000, -600], [6400, -1000]]), end };
    expect(offsetCandidates(onFlex).map((entry) => entry[0]!.legIndex)).toEqual([1]);
    // East, then the "step" is the runout's chord: nothing.
    expect(offsetCandidates({ ...run([[0, 0], [3000, 0], [3000, -600], [6000, -600]]), end })).toEqual([]);
  });

  it('an L or a U is not a step', () => {
    expect(offsetCandidates(run([[0, 0], [3000, 0], [3000, -3000]]))).toEqual([]);
    expect(offsetCandidates(run([[0, 0], [3000, 0], [3000, -600], [0, -600]]))).toEqual([]);
  });

  it('two steps in a run: each made', () => {
    const twice = run([[0, 0], [2000, 0], [2000, -400], [5000, -400], [5000, -800], [8000, -800]]);
    expect(withAngledOffsets(twice, () => true).made.map((entry) => entry.legIndex)).toEqual([1, 3]);
  });
});

// The user's hall of 27 November (docs/hvac-duct-shape.md, part 4): most square steps had a take-off on a leg either
// side of them, so were left square. A take-off on the leg before or after a step stays where it is in the room.
describe('a step beside a take-off', () => {
  const step = run([[0, 0], [3000, 0], [3000, -600], [6000, -600]]);
  const tap = (legIndex: number, stationMm: number) => ({ legIndex, stationMm, halfMm: 125 });

  it('a take-off on the leg after the step: the step made, the take-off where it was (its station back by half the run-on)', () => {
    const { spec, made, moved } = withAngledOffsets(step, () => true, { taps: [tap(2, 1500)], tapClearMm: 150 });
    expect(made).toEqual([{ legIndex: 1, angleDeg: 45 }]);
    expect(moved).toEqual([{ legIndex: 2, byMm: -300 }]);
    // On the leg after: 1,500 from its old start (3000, -600) and 1,200 from its new one (3300, -600), both at x 4,500.
    expect(spec.path[2]!.x + 1500 - 300).toBe(4500);
  });

  it('a take-off on the leg before the step, clear of its new corner: made, nothing moves', () => {
    const { made, moved } = withAngledOffsets(step, () => true, { taps: [tap(0, 2000)], tapClearMm: 150 });
    expect(made).toEqual([{ legIndex: 1, angleDeg: 45 }]);
    expect(moved).toEqual([]);
  });

  it('a take-off the new corner would reach: that angle refused (a steeper one may fit); on the step itself: square', () => {
    // 700 mm along the leg after: 45° moves its start 300 on, leaving 400 for the take-off's half and clearance.
    expect(withAngledOffsets(step, () => true, { taps: [tap(2, 700)], tapClearMm: 150 }).made).toEqual([{ legIndex: 1, angleDeg: 45 }]);
    // 400 along: 45° leaves 100 (needs 275), 60° 227: neither; 30° does not fit the legs at all.
    expect(withAngledOffsets(step, () => true, { taps: [tap(2, 400)], tapClearMm: 150 }).made).toEqual([]);
    // 2,600 along the leg before (3,000 long): its new corner at 2,700 (45°) or 2,827 (60°) is within 275 of it.
    expect(withAngledOffsets(step, () => true, { taps: [tap(0, 2600)], tapClearMm: 150 }).made).toEqual([]);
    expect(withAngledOffsets(step, () => true, { taps: [tap(1, 300)], tapClearMm: 150 }).made).toEqual([]);
  });
});

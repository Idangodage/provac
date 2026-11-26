// Before Phase 2 Part 4, Part C (15 November 2026): a crossover's geometry, the one every stage reads. The crossed duct
// (the main) keeps its level; the smaller goes under first, over where only the upper room fits, 25 mm clear; flattened
// to the same area where the room is short (up to 4 : 1, never under 150 mm), else no crossing there, with the reason.
import { describe, expect, it } from 'vitest';

import type { HvacElement } from '../../../../types';

import { CROSSING_MAX_ASPECT, CROSSING_MIN_HEIGHT_MM, planDuctCrossing, verticalOffsetReachMm, withDuctCrossings, type CrossedDuct, type DuctCrossingRoom } from './ductCrossing';
import { planDuctRunSpec } from './ductFabricationPlanner';
import { resolveDuctSettings } from './ductSettings';
import { buildDuctRunElement, type DuctRunSpec } from './ductTypes';
import { findDuctClashes } from './ductVolumes';

const settings = resolveDuctSettings({ soffitMm: 3800 });
// A main 400 high (25 insulation): its outer band 3325 to 3775, hung 25 under the soffit's 50 mm hanger gap... and
// the crossing duct (500 x 300, 25 insulation) routed at the same top: clear bottom 3450.
const room = (overrides: Partial<DuctCrossingRoom> = {}): DuctCrossingRoom => ({
  crossedBottomZ: 3300, crossedTopZ: 3750, soffitZ: 3800, floorZ: 2900, levelZ: 3450, insulationMm: 25, ...overrides,
});
const duct = { widthMm: 500, heightMm: 300 };

describe('a crossover', () => {
  it('goes under at its own size where the room is there, 25 mm clear of the main', () => {
    const made = planDuctCrossing(duct, room(), settings);
    expect(made.ok).toBe(true);
    if (!made.ok) return;
    // Its outer top at 3300 − 25 = 3275: clear top 3250, clear bottom 2950 (outer 2925, over the 2900 floor).
    expect(made.plan).toMatchObject({ side: 'under', flattened: false, section: duct, levelZ: 2950, stepMm: 500 });
    // A 500 step holds two elbows (each 150 + 50): the drop 200 before the face plus the gap and insulation.
    expect(made.plan.approachMm).toBe(25 + 25 + 200);
    expect(made.plan.leadMm).toBe(200);
  });

  it('flattened to the same area where the room under is short: up to 4 : 1, never under 150 mm', () => {
    const made = planDuctCrossing(duct, room({ floorZ: 3000 }), settings);
    expect(made.ok).toBe(true);
    if (!made.ok) return;
    // 3275 − 3000 = 275 outer: 225 clear, 200 on the 50 mm step; 500 x 300 = 0.15 m² → 750 x 200 (3.75 : 1).
    expect(made.plan).toMatchObject({ side: 'under', flattened: true, section: { widthMm: 750, heightMm: 200 }, levelZ: 3050 });
    expect(made.plan.section.widthMm / made.plan.section.heightMm).toBeLessThanOrEqual(CROSSING_MAX_ASPECT);
    expect(made.plan.section.heightMm).toBeGreaterThanOrEqual(CROSSING_MIN_HEIGHT_MM);
    // The flattening transition is made on the upper level, before the drop: its length is in the lead.
    expect(made.plan.leadMm).toBeGreaterThan(made.plan.approachMm);
  });

  it('over where only the upper room fits; with no floor known, over only; else the reason', () => {
    const over = planDuctCrossing(duct, room({ floorZ: 3150, soffitZ: 4500 }), settings);
    expect(over.ok && over.plan).toMatchObject({ side: 'over', levelZ: 3750 + 25 + 25 });
    const noFloor = planDuctCrossing(duct, room({ floorZ: null }), settings);
    expect(noFloor.ok ? null : noFloor.reason).toMatch(/^the void is \d+ mm at the crossing; the two ducts need \d+ \(with nothing said under the ducts, a crossing goes over\)$/);
    const none = planDuctCrossing(duct, room({ floorZ: 3150 }), settings);
    // (3800 − 25 − 3150 = 625 of void, its insulation's own air under the soffit; 150 + 50 flattened at least, the main's
    // 450 and the 25 gap: 675.)
    expect(none.ok ? null : none.reason).toBe('the void is 625 mm at the crossing; the two ducts need 675');
  });

  it('a round duct crosses at its own size, never flattened', () => {
    const round = { widthMm: 300, heightMm: 300, diameterMm: 300 };
    const made = planDuctCrossing(round, room(), settings);
    expect(made.ok && made.plan).toMatchObject({ side: 'under', flattened: false, section: round });
    const short = planDuctCrossing(round, room({ floorZ: 3000 }), settings);
    expect(short.ok).toBe(false);
  });
});

describe('a vertical offset\'s reach', () => {
  it('two elbows where the step holds them, else one ogee (the planner\'s choice)', () => {
    // 300 high: an elbow takes 150 + 50 each side; a 500 step holds two.
    expect(verticalOffsetReachMm(500, 300, settings)).toBe(200);
    // A 250 step does not: an ogee, R = 1.5 x 300 = 450, its arcs' half run (311) and neck (50).
    expect(verticalOffsetReachMm(250, 300, settings)).toBeCloseTo(361.3, 0);
  });
});

describe('a run with its crossovers made', () => {
  // The main: a 400 x 400 run along y at x 5025 (25 insulation): outer x 4800 to 5250, outer band 3325 to 3775.
  const main = buildDuctRunElement({
    version: 1, service: 'supply', construction: 'gi-nbr', path: [{ x: 5025, y: -3000, z: 3350 }, { x: 5025, y: 3000, z: 3350 }],
    legs: [{ widthMm: 400, heightMm: 400 }], insulationThicknessMm: 25, pressureClassPa: null, jointSystem: null,
    start: { kind: 'open' }, end: { kind: 'end-cap' }, nodeOverrides: {}, locked: false,
  }, { id: 'main' }) as HvacElement;
  const crossedMain: CrossedDuct = { id: 'main', minX: 4800, maxX: 5250, minY: -3025, maxY: 3025, bottomZ: 3325, topZ: 3775 };
  const crossing = (to: number): DuctRunSpec => ({
    version: 1, service: 'return', construction: 'gi-nbr', path: [{ x: 0, y: 0, z: 3450 }, { x: to, y: 0, z: 3450 }],
    legs: [{ widthMm: 500, heightMm: 300 }], insulationThicknessMm: 25, pressureClassPa: null, jointSystem: null,
    start: { kind: 'open' }, end: { kind: 'end-cap' }, nodeOverrides: {}, locked: false,
  });
  const clashesWithMain = (spec: DuctRunSpec) => {
    const run = { ...buildDuctRunElement(spec, { id: 'run' }), id: 'run' } as HvacElement;
    return findDuctClashes([main, run], settings, []).filter((clash) => clash.kind === 'duct');
  };

  it('under the main: down before it, under, up after it; planned clean, clear of the main', () => {
    const before = crossing(10000);
    expect(clashesWithMain(before)).toHaveLength(1);
    const { spec, made, failures } = withDuctCrossings(before, [crossedMain], { soffitZ: 3800, floorZ: 2900 }, settings);
    expect(failures).toEqual([]);
    expect(made.map((entry) => [entry.id, entry.plan.side])).toEqual([['main', 'under']]);
    // The drop 250 before the main's near face (4800), the rise 250 past its far face (5250); under it at 3325 − 25 −
    // 25 − 300 = 2975.
    expect(spec.path.map((point) => [Math.round(point.x), Math.round(point.z)])).toEqual([[0, 3450], [4550, 3450], [4550, 2975], [5500, 2975], [5500, 3450], [10000, 3450]]);
    expect(spec.nodeOverrides).toEqual({ 1: { crossing: { side: 'under', role: 'start' } }, 4: { crossing: { side: 'under', role: 'end' } } });
    const planned = planDuctRunSpec('run', spec, { settings, scene: [] });
    expect(planned.issues.filter((issue) => issue.severity === 'error')).toEqual([]);
    expect(clashesWithMain(spec)).toEqual([]);
  });

  it('flattened under a main where the void is short, its transitions on its own level', () => {
    const { spec, made } = withDuctCrossings(crossing(10000), [crossedMain], { soffitZ: 3800, floorZ: 3000 }, settings);
    // 3300 − 3000 = 300 outer under it: 250 clear; 500 x 300 kept in area: 600 x 250.
    expect(made[0]!.plan).toMatchObject({ flattened: true, section: { widthMm: 600, heightMm: 250 } });
    expect(spec.legs.map((leg) => `${leg.widthMm}x${leg.heightMm}`)).toEqual(['500x300', '600x250', '600x250', '600x250', '600x250', '600x250', '500x300']);
    expect(spec.nodeOverrides[1]?.crossing).toEqual({ side: 'under', role: 'start', heightMm: 250 });
    const planned = planDuctRunSpec('run', spec, { settings, scene: [] });
    expect(planned.issues.filter((issue) => issue.severity === 'error')).toEqual([]);
    expect(planned.pieces.filter((piece) => piece.kind === 'transition')).toHaveLength(2);
    expect(clashesWithMain(spec)).toEqual([]);
  });

  it('none where the leg has no room for it: the run as it was, and why', () => {
    // (It ends 350 mm past the main's far face: the rise and its lead need 450.)
    const short = crossing(5600);
    const { spec, made, failures } = withDuctCrossings(short, [crossedMain], { soffitZ: 3800, floorZ: 2900 }, settings);
    expect(made).toEqual([]);
    expect(spec).toBe(short);
    expect(failures[0]).toMatch(/^main: no room on the leg for the crossover/);
  });
});
